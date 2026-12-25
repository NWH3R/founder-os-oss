import { destinations, eventTypes, sources } from "../public/integrations.js";
import { parseMoney } from "../public/metrics.js";
import { entities } from "../public/schema.js";
import { checkUrl, ConnectError, deliver, fetchSource, isEvent, runAction, sha256 } from "./connectors.js";
import { save, ValidationError } from "./db.js";

/*
 * Connections to other services: stored keys, live figures, outgoing events and the incoming API.
 * People fetched from a source are passed to the browser and never stored. Only the figures are kept, one row per day.
 */

const b64 = { encode: (bytes) => btoa(String.fromCharCode(...bytes)), decode: (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) };

/** Encrypts stored keys with AES-GCM. `secret` is 32 random bytes in base64, kept outside the database. */
export async function createVault(secret) {
  const raw = b64.decode(secret);
  if (raw.length !== 32) throw new Error("The encryption key must be 32 bytes in base64.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return {
    seal: async (value) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)));
      return `${b64.encode(iv)}.${b64.encode(new Uint8Array(data))}`;
    },
    open: async (sealed) => {
      try {
        const [iv, data] = sealed.split(".").map(b64.decode);
        return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data)));
      } catch {
        throw new ConnectError("The stored key cannot be read with this encryption key. Remove this connection and add it again.");
      }
    },
  };
}

const today = () => new Date().toISOString().slice(0, 10);
const need = (ctx) => {
  if (!ctx.vault) throw new ValidationError("Set the SECRETS_KEY secret first, so that keys can be stored encrypted. See docs/integrations.md.");
};
const notInDemo = (ctx) => {
  if (ctx.demo) throw new ValidationError("The demonstration does not connect to real services. Start the normal version to do this.");
};
const definition = (kind) => (Object.hasOwn(sources, kind) ? sources[kind] : Object.hasOwn(destinations, kind) ? destinations[kind] : null);
const one = async (db, id) => {
  const row = (await db.all("SELECT * FROM integrations WHERE id = ?", [id]))[0];
  if (!row) throw new ValidationError("Connection not found.");
  return row;
};
const secretsOf = async (ctx, row) => ({ ...JSON.parse(row.config), ...(row.secret ? await ctx.vault.open(row.secret) : {}) });

/** Everything about the connections except the keys. */
export async function listIntegrations(ctx) {
  const [rows, points, changes] = await ctx.db.batch([
    ["SELECT id, created_at, kind, name, business_id, config, events, last_at, last_ok, last_error, metrics FROM integrations ORDER BY id", []],
    ["SELECT integration_id, day, figures FROM integration_days WHERE day >= ? ORDER BY day", [new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)]],
    ["SELECT integration_id, at, action, person_id, ok, message FROM integration_actions ORDER BY id DESC LIMIT 100", []],
  ]);
  return {
    changes,
    ready: Boolean(ctx.vault),
    items: rows.map((r) => ({
      ...r, config: JSON.parse(r.config), events: JSON.parse(r.events), metrics: JSON.parse(r.metrics),
      days: points.filter((p) => p.integration_id === r.id).map((p) => ({ day: p.day, ...JSON.parse(p.figures) })),
    })),
  };
}

const nameOf = (v, fallback) => {
  const name = typeof v === "string" && v.trim() ? v.trim() : fallback;
  if (name.length > 80) throw new ValidationError("Name: is too long.");
  return name;
};
const businessOf = async (db, v) => {
  if (v === null || v === undefined || v === "") return null;
  if (!Number.isSafeInteger(v) || !(await db.all("SELECT id FROM businesses WHERE id = ?", [v])).length) throw new ValidationError("Unknown business.");
  return v;
};
const eventsOf = (kind, v) => {
  if (!Object.hasOwn(destinations, kind)) return [];
  if (!Array.isArray(v) || !v.length || !v.every(isEvent)) throw new ValidationError("Choose at least one event to send.");
  return [...new Set(v)];
};

/** Splits the submitted fields into visible settings and secrets, checking each against the catalogue. */
function readFields(kind, input) {
  const config = {};
  const secrets = {};
  for (const f of definition(kind).fields) {
    const v = typeof input?.[f.name] === "string" ? input[f.name].trim() : "";
    if (!v) {
      if (!f.optional) throw new ValidationError(`${f.label} is required.`);
      continue;
    }
    if (v.length > 2000 || /[\r\n]/.test(v)) throw new ValidationError(`${f.label}: is not valid.`);
    if (f.options && !f.options.includes(v)) throw new ValidationError(`${f.label}: is not an allowed option.`);
    (f.secret ? secrets : config)[f.name] = v;
  }
  return { config, secrets };
}

async function record(db, id, snapshot) {
  const figures = JSON.stringify(Object.fromEntries(snapshot.metrics.map((m) => [m.key, m.value])));
  await db.batch([
    ["UPDATE integrations SET metrics = ?, last_at = ?, last_ok = 1, last_error = NULL WHERE id = ?", [JSON.stringify(snapshot.metrics), new Date().toISOString(), id]],
    ["INSERT INTO integration_days (integration_id, day, figures) VALUES (?, ?, ?) ON CONFLICT (integration_id, day) DO UPDATE SET figures = excluded.figures", [id, today(), figures]],
  ]);
}
const fail = (db, id, error) => db.run("UPDATE integrations SET last_at = ?, last_ok = 0, last_error = ? WHERE id = ?", [new Date().toISOString(), error, id]);
const reason = (e) => (e instanceof ConnectError ? e.message : "Something unexpected went wrong.");

const sameKey = (secrets) => {
  if (secrets.manage_key && secrets.manage_key === secrets.key) throw new ValidationError("Use a different key for managing than for reading.");
};

/** Adds a connection. A source must answer correctly before it is saved. */
export async function connect(ctx, input) {
  notInDemo(ctx);
  const kind = input?.kind;
  if (!definition(kind)) throw new ValidationError("Unknown integration.");
  need(ctx);
  const { config, secrets } = readFields(kind, input.fields);
  if (kind === "app") {
    sameKey(secrets);
    const twin = (await ctx.db.all("SELECT name, config FROM integrations WHERE kind = 'app'")).find((r) => JSON.parse(r.config).url === config.url);
    if (twin) throw new ValidationError(`This address is already connected as ${twin.name}.`);
    if (secrets.manage_key) config.manage = true; // visible, so the page knows without opening the key
  }
  const events = eventsOf(kind, input.events);
  const business = await businessOf(ctx.db, input.business_id);
  let snapshot;
  try {
    if (Object.hasOwn(sources, kind)) snapshot = await fetchSource(kind, { ...config, ...secrets }, ctx.net);
    else if (secrets.url) checkUrl(secrets.url, destinations[kind].host);
  } catch (e) {
    if (e instanceof ConnectError) throw new ValidationError(e.message);
    throw e;
  }
  const name = nameOf(input.name, snapshot?.app || definition(kind).name);
  const { lastInsertRowid: id } = await ctx.db.run("INSERT INTO integrations (kind, name, business_id, config, secret, events) VALUES (?, ?, ?, ?, ?, ?)",
    [kind, name, business, JSON.stringify(config), Object.keys(secrets).length ? await ctx.vault.seal(secrets) : null, JSON.stringify(events)]);
  if (snapshot) await record(ctx.db, id, snapshot);
  return { id, ...snapshot };
}

/**
 * The name, business and events can change, and an app can get a management key for the address it already has.
 * A new address means a new connection, so a key never goes to a new address.
 */
export async function changeIntegration(ctx, id, input) {
  const row = await one(ctx.db, id);
  await ctx.db.run("UPDATE integrations SET name = ?, business_id = ?, events = ? WHERE id = ?",
    [nameOf(input?.name, row.name), await businessOf(ctx.db, input?.business_id), JSON.stringify(eventsOf(row.kind, input?.events)), id]);
  if (row.kind !== "app" || !input?.fields?.manage_key) return;
  notInDemo(ctx);
  need(ctx);
  const { key } = await ctx.vault.open(row.secret);
  const { config, secrets } = readFields("app", { url: JSON.parse(row.config).url, key, manage_key: input.fields.manage_key });
  sameKey(secrets);
  await ctx.db.run("UPDATE integrations SET config = ?, secret = ? WHERE id = ?", [JSON.stringify({ ...config, manage: true }), await ctx.vault.seal(secrets), id]);
}
export const removeIntegration = async (ctx, id) => {
  await one(ctx.db, id);
  await ctx.db.batch([["DELETE FROM integration_days WHERE integration_id = ?", [id]], ["DELETE FROM integration_actions WHERE integration_id = ?", [id]], ["DELETE FROM integrations WHERE id = ?", [id]]]);
};

/** Fetches a source now. Returns the people and events, which are not stored. */
export async function sync(ctx, id) {
  const row = await one(ctx.db, id);
  if (!Object.hasOwn(sources, row.kind)) throw new ValidationError("This connection has no figures to fetch.");
  if (ctx.demo) return demoSnapshot(id - 1);
  need(ctx);
  try {
    const snapshot = await fetchSource(row.kind, await secretsOf(ctx, row), ctx.net);
    await record(ctx.db, id, snapshot);
    return snapshot;
  } catch (e) {
    await fail(ctx.db, id, reason(e));
    throw e instanceof ConnectError ? new ValidationError(e.message) : e;
  }
}
/** Hourly, so the daily figures exist even when nobody opens the page. */
export async function syncAll(ctx) {
  if (ctx.demo || !ctx.vault) return;
  for (const { id, kind } of await ctx.db.all("SELECT id, kind FROM integrations")) {
    if (Object.hasOwn(sources, kind)) await sync(ctx, id).catch((e) => e instanceof ValidationError || console.error(e));
  }
}

/** Runs one action in the owner's app. Written down before it is sent, so an interrupted request leaves a trace. */
export async function manage(ctx, id, input) {
  notInDemo(ctx);
  const row = await one(ctx.db, id);
  need(ctx);
  const secrets = await secretsOf(ctx, row);
  if (row.kind !== "app" || !secrets.manage_key) throw new ValidationError("Managing is not turned on for this app. Add its management key first.");
  const { action, person_id: person = null, request_id: request, input: values = {} } = input ?? {};
  if (typeof action !== "string" || !/^[a-z][a-z0-9_.-]{0,59}$/.test(action)) throw new ValidationError("Unknown action.");
  if (person !== null && (typeof person !== "string" || !person || person.length > 200)) throw new ValidationError("Unknown person.");
  if (typeof request !== "string" || !/^[0-9a-f-]{36}$/.test(request)) throw new ValidationError("The request has no valid id.");
  const pairs = values && typeof values === "object" && !Array.isArray(values) ? Object.entries(values) : null;
  if (!pairs || pairs.length > 6 || !pairs.every(([k, v]) => /^[a-z][a-z0-9_]{0,39}$/.test(k) && ((typeof v === "string" && v.length <= 500) || Number.isFinite(v)))) throw new ValidationError("The details of the action are not valid.");
  const { lastInsertRowid: entry } = await ctx.db.run("INSERT INTO integration_actions (integration_id, at, action, person_id) VALUES (?, ?, ?, ?)", [id, new Date().toISOString(), action, person]);
  const note = (ok, message) => ctx.db.run("UPDATE integration_actions SET ok = ?, message = ? WHERE id = ?", [ok, message, entry]);
  try {
    const message = await runAction(secrets, { action, person_id: person, input: values, request_id: request }, ctx.net);
    await note(1, message);
    return { ok: true, message };
  } catch (e) {
    await note(0, reason(e));
    throw e instanceof ConnectError ? new ValidationError(e.message) : e;
  }
}

// ---- Outgoing events

const watched = ["contacts", "companies", "deals", "activities", "tasks"];
export const rowBefore = async (db, name, id) => (watched.includes(name) && id !== undefined ? (await db.all(`SELECT * FROM ${name} WHERE id = ?`, [id]))[0] : undefined);

export function eventsFor(name, before, after) {
  if (!before) return [`${entities[name].one}.created`, ...(name === "deals" && ["won", "lost"].includes(after.stage) ? [`deal.${after.stage}`] : []), ...(name === "tasks" && after.status === "done" ? ["task.done"] : [])];
  if (name === "deals" && before.stage !== after.stage) return ["deal.stage_changed", ...(["won", "lost"].includes(after.stage) ? [`deal.${after.stage}`] : [])];
  if (name === "tasks" && before.status !== "done" && after.status === "done") return ["task.done"];
  return [];
}

/** The record as another tool wants it: names instead of ids, amounts in currency units instead of cents. */
async function publicRecord(db, name, row) {
  const out = { id: row.id };
  for (const f of entities[name].fields) {
    const v = row[f.name];
    if (f.type === "business" || f.type === "ref") {
      const table = f.to ?? "businesses";
      out[f.name.replace(/_id$/, "")] = v === null ? null : ((await db.all(`SELECT ${entities[table].display ?? "name"} AS label FROM ${table} WHERE id = ?`, [v]))[0]?.label ?? null);
    } else out[f.name] = f.type === "money" && v !== null ? v / 100 : v;
  }
  return out;
}
function describe(event, r) {
  const main = r.title ?? r.summary ?? r.name;
  const extra = [r.company, event === "deal.stage_changed" && r.stage, event.startsWith("deal.") && r.value !== null && `€${r.value.toFixed(2).replace(".00", "")}${r.billing === "monthly" ? "/month" : ""}`].filter(Boolean);
  return `${eventTypes[event]}: ${main}${extra.length ? ` (${extra.join(", ")})` : ""}`;
}

async function sendTo(ctx, row, data) {
  try {
    await deliver(row.kind, await secretsOf(ctx, row), data, ctx.net, ctx.retryWait);
    await ctx.db.run("UPDATE integrations SET last_at = ?, last_ok = 1, last_error = NULL WHERE id = ?", [new Date().toISOString(), row.id]);
  } catch (e) {
    await fail(ctx.db, row.id, reason(e));
    throw e;
  }
}

/** Tells every destination that asked for it what just changed. Never throws: saving a record must not depend on it. */
export async function notify(ctx, name, before, id) {
  if (ctx.demo || !ctx.vault || !watched.includes(name)) return;
  try {
    const targets = (await ctx.db.all("SELECT * FROM integrations WHERE events <> '[]'")).map((r) => ({ ...r, events: JSON.parse(r.events) }));
    if (!targets.length) return;
    const after = (await ctx.db.all(`SELECT * FROM ${name} WHERE id = ?`, [id]))[0];
    if (!after) return;
    const wanted = eventsFor(name, before, after).filter((e) => targets.some((t) => t.events.includes(e)));
    if (!wanted.length) return;
    const shown = await publicRecord(ctx.db, name, after);
    // Destinations in parallel, but each one receives its events in order.
    await Promise.all(targets.map(async (t) => {
      for (const event of wanted.filter((e) => t.events.includes(e))) {
        const data = { event, sent_at: new Date().toISOString(), text: describe(event, shown), ...(event === "deal.stage_changed" ? { previous_stage: before.stage } : {}), record: shown };
        await sendTo(ctx, t, data).catch(() => {}); // the reason is shown under Connected
      }
    }));
  } catch (e) {
    console.error(e);
  }
}
export async function sendTest(ctx, id) {
  notInDemo(ctx);
  need(ctx);
  const row = await one(ctx.db, id);
  if (!Object.hasOwn(destinations, row.kind)) throw new ValidationError("This connection does not receive events.");
  try {
    await sendTo(ctx, row, { event: "test", sent_at: new Date().toISOString(), text: "Test message from Founder OS", record: { id: 0, name: "Test" } });
  } catch (e) {
    throw e instanceof ConnectError ? new ValidationError(e.message) : e;
  }
}

// ---- Incoming API: POST /api/in with a key made here

const KEY = /^fos_in_[0-9a-f]{64}$/;
const incoming = { contact: "contacts", company: "companies", deal: "deals", activity: "activities", task: "tasks", idea: "ideas", lead: "leads" };

/** The key is shown once. Only its SHA-256 is stored, which is enough for 256 random bits. */
export async function createKey(ctx, input) {
  notInDemo(ctx);
  const key = `fos_in_${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const { lastInsertRowid: id } = await ctx.db.run("INSERT INTO integrations (kind, name, secret) VALUES ('inbound', ?, ?)", [nameOf(input?.name, "Incoming key"), await sha256(key)]);
  return { id, key };
}

const text = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
/** Accepts what automation tools send: text for numbers, names instead of ids, amounts in euros. */
async function toRow(db, name, data) {
  const row = {};
  for (const f of entities[name].fields) {
    const v = text(data[f.name]);
    if (f.type === "business" || f.type === "ref") {
      const base = f.name.replace(/_id$/, "");
      const label = text(data[base]);
      if (f.to === "contacts" && text(data.contact_email)) {
        const found = (await db.all("SELECT id FROM contacts WHERE lower(email) = lower(?)", [text(data.contact_email)]))[0];
        if (!found) throw new ValidationError("contact_email: no contact has that email.");
        row[f.name] = found.id;
      } else if (label && f.to !== "deals" && f.to !== "contacts") {
        const table = f.to ?? "businesses";
        const found = (await db.all(`SELECT id FROM ${table} WHERE lower(name) = lower(?) ORDER BY id LIMIT 1`, [label]))[0];
        if (!found && table === "businesses") throw new ValidationError(`business: "${label.slice(0, 60)}" does not exist.`);
        row[f.name] = found ? found.id : await save(db, "companies", { name: label, status: "prospect" });
      }
    } else if (!v) continue;
    else if (f.type === "money") {
      row[f.name] = parseMoney(v);
      if (row[f.name] === null) throw new ValidationError(`${f.label}: use a number like 1250.50.`);
    } else if (f.type === "int") row[f.name] = Number(v);
    else row[f.name] = v;
  }
  return row;
}
const defaults = {
  contacts: () => ({ outreach: "ok" }), companies: () => ({ status: "prospect" }), deals: () => ({ stage: "lead", billing: "one-off" }),
  activities: () => ({ date: today(), kind: "note", status: "done" }), tasks: () => ({ priority: "P2", status: "todo" }),
};

export async function receive(ctx, authorization, readJson) {
  const key = /^Bearer (.+)$/.exec(authorization ?? "")?.[1] ?? "";
  const owner = KEY.test(key) && (await ctx.db.all("SELECT id FROM integrations WHERE kind = 'inbound' AND secret = ?", [await sha256(key)]))[0];
  if (!owner) return { status: 401, body: { error: "Unknown key." } };
  const { type, data, ...flat } = (await readJson()) ?? {};
  if (!Object.hasOwn(incoming, type)) throw new ValidationError(`type must be one of: ${Object.keys(incoming).join(", ")}.`);
  const name = incoming[type];
  const row = await toRow(ctx.db, name, data && typeof data === "object" ? data : flat);
  let id;
  let before;
  if (name === "contacts" && row.email) before = (await ctx.db.all("SELECT * FROM contacts WHERE lower(email) = lower(?)", [row.email]))[0];
  if (before) {
    // Fill in what was sent, but never undo someone's request not to be contacted.
    id = await save(ctx.db, name, { ...before, ...row, outreach: before.outreach === "do not contact" ? before.outreach : (row.outreach ?? before.outreach) }, before.id);
  } else id = await save(ctx.db, name, { ...defaults[name]?.(), ...row });
  await ctx.db.run("UPDATE integrations SET last_at = ?, last_ok = 1 WHERE id = ?", [new Date().toISOString(), owner.id]);
  ctx.later(notify(ctx, name, before, id));
  return { status: before ? 200 : 201, body: { id, created: !before } };
}

// ---- Fictional figures for the demonstration

const demoFigures = (app, i) => ({
  active_now: [4 + ((13 - i) % 3), 2, 1][app],
  ...Object.fromEntries(Object.entries({ active_24h: 58 + i * 3 + (i % 4) * 5, active_7d: 190 + i * 6, users_total: 840 + i * 11, users_new_24h: 7 + (i % 5) * 2, paying_customers: 61 + Math.floor(i / 2) }).map(([k, v]) => [k, Math.round(v / [1, 3, 7][app])])),
  mrr_cents: [149_400, 49_300, 21_100][app] - (13 - i) * [1_990, 700, 300][app],
});
const demoLabels = { active_now: "On now", active_24h: "Active today", active_7d: "Active this week", users_total: "Users", users_new_24h: "New today", paying_customers: "Paying", mrr_cents: "MRR" };
function demoSnapshot(app = 0) {
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const people = [
    [["Ines Moreau", 0], ["Tomas Weber", 1], ["Priya Nair", 2], ["Jonas Lind", 4], ["Sofia Rossi", 26], ["Marek Nowak", 71], ["Aiko Tanaka", 190], ["Lena Fischer", 600]],
    [["Omar Haddad", 1], ["Clara Dubois", 3], ["Nils Berg", 65], ["Yara Costa", 430]],
    [["Ruth Keller", 2], ["Pavel Dvorak", 12], ["Amara Obi", 1500]],
  ][app];
  const contacts = { "Ines Moreau": "ines@alder.example", "Tomas Weber": "tomas@brightwave.example" }; // the same people as in seed.js
  const person = (id, label, extra) => ({ id, label, target: "person", description: "", danger: false, fields: [], ...extra });
  return {
    actions: [
      person("user.change_plan", "Change plan", { fields: [{ name: "plan", label: "New plan", type: "select", optional: false, options: ["Free", "Pro", "Team"] }] }),
      person("user.extend_trial", "Extend trial", { fields: [{ name: "days", label: "Days", type: "number", optional: false, options: [] }] }),
      person("user.suspend", "Suspend user", { danger: true, description: "The person is signed out and cannot sign in until restored." }),
      { ...person("app.maintenance_on", "Turn on maintenance mode", { danger: true, description: "Visitors see a maintenance page." }), target: "app" },
      { ...person("app.announce", "Show an announcement", { fields: [{ name: "text", label: "Text", type: "text", optional: false, options: [] }] }), target: "app" },
    ],
    metrics: Object.entries(demoFigures(app, 13)).map(([key, value]) => ({ key, label: demoLabels[key], value, unit: key === "mrr_cents" ? "eur" : "count" })),
    people: people.map(([name, seen], i) => ({ id: `demo-${app}-${i}`, name, email: contacts[name] ?? `${name.split(" ")[0].toLowerCase()}@users.example`, plan: ["Pro", "Team", "Free"][i % 3], status: "active", last_seen_at: ago(seen), created_at: ago(60 * 24 * (80 - i * 9)) })),
    events: [
      [[3, "signup", "New sign-up on the Free plan"], [41, "upgrade", "Upgraded from Free to Pro"], [190, "signup", "New sign-up on the Team plan"], [700, "cancelled", "Pro plan cancelled"]],
      [[18, "signup", "New sign-up on the Free plan"], [260, "upgrade", "Upgraded from Pro to Team"]],
      [[95, "signup", "New sign-up on the Free plan"], [1440, "payment", "Payment failed"]],
    ][app].map(([m, type, words]) => ({ at: ago(m), type, text: words })),
  };
}
export async function seedDemoIntegration(db) {
  const now = new Date();
  for (const [app, name] of ["Northwind", "Harbor", "Orchard"].entries()) {
    await db.run("INSERT INTO integrations (id, kind, name, business_id, config, metrics, last_at, last_ok) VALUES (?, 'app', ?, (SELECT id FROM businesses WHERE name = ?), ?, ?, ?, 1)",
      [app + 1, name, name, JSON.stringify({ url: `https://app.${name.toLowerCase()}.example/api/founder-os`, manage: true }), JSON.stringify(demoSnapshot(app).metrics), now.toISOString()]);
    await db.batch(Array.from({ length: 14 }, (_, i) => ["INSERT INTO integration_days (integration_id, day, figures) VALUES (?, ?, ?)", [app + 1, new Date(now - (13 - i) * 86_400_000).toISOString().slice(0, 10), JSON.stringify(demoFigures(app, i))]]));
  }
}
