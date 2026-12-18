import { DatabaseSync } from "node:sqlite";
import { ensureSchema } from "./db.js";

/** Adapter over Node's built-in SQLite, for the local server and the tests. */
export function nodeAdapter(file) {
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  const rows = (sql, args = []) => raw.prepare(sql).all(...args);
  return {
    raw,
    all: async (sql, args) => rows(sql, args),
    run: async (sql, args = []) => {
      const r = raw.prepare(sql).run(...args);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    batch: async (statements) => {
      raw.exec("BEGIN");
      try {
        const out = statements.map(([sql, args]) => rows(sql, args));
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => raw.close(),
  };
}

export async function openDb(file) {
  const db = nodeAdapter(file);
  await ensureSchema(db);
  return db;
}
