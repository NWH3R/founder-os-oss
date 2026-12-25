import { entities } from "../public/schema.js";

/*
 * Storage shared by the local Node server and the Cloudflare Worker. It only talks to an adapter:
 *   all(sql, args)  -> rows
 *   run(sql, args)  -> { changes, lastInsertRowid }
 *   batch([[sql, args], ...]) -> rows[] per statement; all statements succeed or none do
 * Node's adapter is in node-db.js, D1's in worker/src/d1.js.
 */

const sqlType = { money: "INTEGER", int: "INTEGER", business: "INTEGER REFERENCES businesses(id)" };
const columnType = (field) =>
  field.type === "ref" ? `INTEGER REFERENCES ${field.to}(id) ON DELETE ${field.onDelete}` : (sqlType[field.type] ?? "TEXT");
const isInteger = (type) => ["money", "int", "business", "ref"].includes(type);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class ValidationError extends Error {}

/** Connections to other services. Not in `entities`, so exports, imports and CSV files never touch stored keys. */
const integrationTables = [
  `CREATE TABLE IF NOT EXISTS integrations (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), kind TEXT NOT NULL, name TEXT NOT NULL, business_id INTEGER,
    config TEXT NOT NULL DEFAULT '{}', secret TEXT, events TEXT NOT NULL DEFAULT '[]', metrics TEXT NOT NULL DEFAULT '[]', last_at TEXT, last_ok INTEGER, last_error TEXT)`,
  "CREATE TABLE IF NOT EXISTS integration_days (integration_id INTEGER NOT NULL, day TEXT NOT NULL, figures TEXT NOT NULL, PRIMARY KEY (integration_id, day))",
  `CREATE TABLE IF NOT EXISTS integration_actions (id INTEGER PRIMARY KEY, integration_id INTEGER NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, person_id TEXT,
    ok INTEGER, message TEXT)`,
];

/** Creates missing tables, columns and indexes. Three queries at most, however many tables there are. */
export async function ensureSchema(db) {
  const tables = Object.entries(entities);
  const columns = (def) => def.fields.map((f) => `${f.name} ${columnType(f)}`);
  await db.batch([
    ...tables.map(([name, def]) => [
      `CREATE TABLE IF NOT EXISTS ${name} (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), ${columns(def).join(", ")})`,
      [],
    ]),
    ...integrationTables.map((sql) => [sql, []]),
  ]);
  const info = await db.batch(tables.map(([name]) => [`PRAGMA table_info(${name})`, []]));
  const missing = [];
  tables.forEach(([name, def], i) => {
    const have = new Set(info[i].map((c) => c.name));
    for (const field of def.fields) if (!have.has(field.name)) missing.push([`ALTER TABLE ${name} ADD COLUMN ${field.name} ${columnType(field)}`, []]);
  });
  const indexes = tables.flatMap(([name, def]) =>
    def.fields.filter((f) => f.unique).map((f) => [`CREATE UNIQUE INDEX IF NOT EXISTS ux_${name}_${f.name} ON ${name}(lower(${f.name})) WHERE ${f.name} IS NOT NULL`, []]));
  if (missing.length || indexes.length) await db.batch([...missing, ...indexes]);
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

/** Returns column values. Money arrives and is stored as integer cents. */
export function validate(name, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError("Expected an object.");
  const out = {};
  for (const field of entities[name].fields) {
    let v = input[field.name];
    if (typeof v === "string") v = v.trim();
    if (v === undefined || v === null || v === "") {
      if (field.required) throw new ValidationError(`${field.label} is required.`);
      out[field.name] = null;
      continue;
    }
    const bad = (why) => new ValidationError(`${field.label}: ${why}.`);
    if (isInteger(field.type)) {
      if (!Number.isSafeInteger(v) || v < 0) throw bad("must be a non-negative whole number");
      if (field.max !== undefined && v > field.max) throw bad(`maximum is ${field.max}`);
    } else {
      if (typeof v !== "string") throw bad("must be text");
      if (v.length > (field.type === "textarea" ? 10_000 : 300)) throw bad("is too long");
      if (field.type === "date" && !isDate(v)) throw bad("is not a valid date");
      if (field.type === "email" && !EMAIL.test(v)) throw bad("is not a valid email address");
      if (field.type === "select" && !field.options.includes(v)) throw bad("is not an allowed option");
    }
    out[field.name] = v;
  }
  if (out.end_date && out.start_date && out.end_date < out.start_date) throw new ValidationError("Ended cannot be before Started.");
  return out;
}

const known = (name) => {
  if (!Object.hasOwn(entities, name)) throw new ValidationError("Unknown module.");
  return entities[name];
};
const friendly = (e) => {
  const message = String(e.message);
  if (message.includes("FOREIGN KEY")) {
    return new ValidationError("That reference is unknown, or other records still depend on this one. Businesses with records cannot be deleted: set the stage to Archived instead.");
  }
  if (message.includes("UNIQUE")) return new ValidationError("A record with that email already exists.");
  return e;
};

export const list = (db, name) => db.all(`SELECT * FROM ${name} ORDER BY ${known(name).order}`);

const insertSql = (name, cols) => `INSERT INTO ${name} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`;

export async function save(db, name, input, id) {
  known(name);
  const row = validate(name, input);
  const cols = Object.keys(row);
  const values = Object.values(row);
  try {
    if (id === undefined) return (await db.run(insertSql(name, cols), values)).lastInsertRowid;
    const r = await db.run(`UPDATE ${name} SET ${cols.map((c) => `${c} = ?`).join(",")} WHERE id = ?`, [...values, id]);
    if (!r.changes) throw new ValidationError("Record not found.");
    return id;
  } catch (e) {
    throw friendly(e);
  }
}

export async function remove(db, name, id) {
  known(name);
  try {
    if (!(await db.run(`DELETE FROM ${name} WHERE id = ?`, [id])).changes) throw new ValidationError("Record not found.");
  } catch (e) {
    throw friendly(e);
  }
}

export async function exportAll(db) {
  const names = Object.keys(entities);
  const rows = await db.batch(names.map((n) => [`SELECT * FROM ${n} ORDER BY ${entities[n].order}`, []]));
  return { app: "founder-os", version: 1, exportedAt: new Date().toISOString(), data: Object.fromEntries(names.map((n, i) => [n, rows[i]])) };
}

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/; // how SQLite writes created_at
/** Replace everything with a previous export. All or nothing: nothing is written unless every record is valid. */
export async function importAll(db, dump) {
  if (dump?.app !== "founder-os" || dump.version !== 1 || !dump.data) throw new ValidationError("Not a Founder OS export.");
  const names = Object.keys(entities); // businesses first, so references resolve
  const inserts = [];
  for (const n of names) {
    for (const record of dump.data[n] ?? []) {
      const row = validate(n, record);
      if (!Number.isSafeInteger(record.id)) throw new ValidationError("Record without an id.");
      const kept = { id: record.id, ...(STAMP.test(record.created_at) ? { created_at: record.created_at } : {}), ...row };
      inserts.push([insertSql(n, Object.keys(kept)), Object.values(kept)]);
    }
  }
  try {
    await db.batch([...[...names].reverse().map((n) => [`DELETE FROM ${n}`, []]), ...inserts]);
  } catch (e) {
    throw friendly(e);
  }
}

export async function toCsv(db, name) {
  const def = known(name);
  const labels = async (table, key) => new Map((await list(db, table)).map((r) => [r.id, r[key]]));
  const lookup = {};
  for (const x of def.fields) {
    if (x.type === "business") lookup[x.name] = await labels("businesses", "name");
    else if (x.type === "ref") lookup[x.name] = await labels(x.to, entities[x.to].display);
  }
  const cell = (v) => {
    let s = v === null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const header = def.fields.map((x) => cell(x.label)).join(",");
  const rows = (await list(db, name)).map((r) =>
    def.fields
      .map((x) => cell(x.type === "money" && r[x.name] !== null ? (r[x.name] / 100).toFixed(2) : lookup[x.name] ? (lookup[x.name].get(r[x.name]) ?? null) : r[x.name]))
      .join(","),
  );
  return [header, ...rows].join("\r\n") + "\r\n";
}

const CONTACT_COLUMNS = Object.fromEntries(entities.contacts.fields.flatMap((x) => [[x.name, x.name], [x.label.toLowerCase(), x.name]]));
const FOUND_COMPANY = "(SELECT id FROM companies WHERE lower(name) = lower(?) ORDER BY id LIMIT 1)";

/**
 * Add contacts from rows keyed by column name or label. A `company` column names a company, created if it is new.
 * Rows whose email already exists are skipped. All or nothing: one invalid row adds none.
 */
export async function importContacts(db, rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new ValidationError("No rows to import.");
  if (rows.length > 5000) throw new ValidationError("At most 5,000 rows at a time.");
  const companies = new Set((await list(db, "companies")).map((c) => c.name.toLowerCase()));
  const emails = new Set((await list(db, "contacts")).map((c) => c.email?.toLowerCase()).filter(Boolean));
  const statements = [];
  let added = 0;
  let skipped = 0;
  rows.forEach((raw, index) => {
    const record = { outreach: "ok" };
    let companyName = null;
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "string" || !value.trim()) continue;
      if (key.trim().toLowerCase() === "company") companyName = value.trim();
      else if (CONTACT_COLUMNS[key.trim().toLowerCase()] && CONTACT_COLUMNS[key.trim().toLowerCase()] !== "company_id") record[CONTACT_COLUMNS[key.trim().toLowerCase()]] = value.trim();
    }
    const email = record.email?.toLowerCase();
    if (email && emails.has(email)) return void skipped++;
    let row;
    try {
      row = validate("contacts", record);
      if (companyName) validate("companies", { name: companyName, status: "prospect" });
    } catch (e) {
      throw new ValidationError(`Row ${index + 2}: ${e.message}`);
    }
    if (companyName && !companies.has(companyName.toLowerCase())) {
      companies.add(companyName.toLowerCase());
      statements.push([insertSql("companies", ["name", "status"]), [companyName, "prospect"]]);
    }
    const cols = Object.keys(row).filter((c) => c !== "company_id");
    statements.push(companyName
      ? [`INSERT INTO contacts (${[...cols, "company_id"].join(",")}) VALUES (${cols.map(() => "?").join(",")}, ${FOUND_COMPANY})`, [...cols.map((c) => row[c]), companyName]]
      : [insertSql("contacts", cols), cols.map((c) => row[c])]);
    if (email) emails.add(email);
    added++;
  });
  if (statements.length) {
    try {
      await db.batch(statements);
    } catch (e) {
      throw friendly(e);
    }
  }
  return { added, skipped };
}
