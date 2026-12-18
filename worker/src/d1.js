/** Adapter over a Cloudflare D1 binding. Same shape as src/node-db.js. */
export function d1Adapter(d1) {
  const bind = (sql, args = []) => d1.prepare(sql).bind(...args);
  return {
    all: async (sql, args) => (await bind(sql, args).all()).results,
    run: async (sql, args) => {
      const { meta } = await bind(sql, args).run();
      return { changes: meta.changes, lastInsertRowid: meta.last_row_id };
    },
    // D1 runs a batch as one transaction and counts it as a single query.
    batch: async (statements) => (await d1.batch(statements.map(([sql, args]) => bind(sql, args)))).map((r) => r.results ?? []),
  };
}
