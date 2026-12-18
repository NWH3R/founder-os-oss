import { entities } from "../public/schema.js";
import { exportAll, importAll, importContacts, remove, save, toCsv, ValidationError } from "./db.js";

/*
 * Every route, independent of where it runs. The Node server (server.js) and the Cloudflare Worker
 * (worker/src/index.js) each authenticate the caller, then pass the request here.
 */

export const MAX_BODY = 5_000_000;
export const publicPaths = {
  "/": "text/html",
  "/app.js": "text/javascript",
  "/schema.js": "text/javascript",
  "/metrics.js": "text/javascript",
  "/csv.js": "text/javascript",
  "/styles.css": "text/css",
};

export const securityHeaders = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const json = (status, body, headers) => ({ status, type: "application/json", body: JSON.stringify(body), headers });

/**
 * request: { method, path, origin, trusted, contentType, body() }
 *   `trusted` is the origin this app is served from; a write from any other origin is refused.
 *   `body()` returns the raw request text and must refuse bodies over MAX_BODY.
 * context: { db, asset(path) -> text | null, demo, backup }
 */
export async function handle(request, { db, asset, demo = false, backup = () => {} }) {
  try {
    const { method, path } = request;
    if (method !== "GET") {
      if (request.origin && request.origin !== request.trusted) return json(403, { error: "Forbidden origin." });
      if (!request.contentType?.startsWith("application/json")) return json(415, { error: "JSON only." });
    }
    const readJson = async () => {
      try {
        return JSON.parse(await request.body());
      } catch (e) {
        throw e instanceof ValidationError ? e : new ValidationError("Invalid JSON.");
      }
    };

    if (method === "GET" && Object.hasOwn(publicPaths, path)) {
      const text = await asset(path);
      return text === null ? json(404, { error: "Not found." }) : { status: 200, type: publicPaths[path], body: text };
    }
    if (method === "GET" && path === "/api/state") return json(200, { demo, ...(await exportAll(db)) });
    if (method === "GET" && path === "/api/export.json") {
      return json(200, await exportAll(db), { "content-disposition": `attachment; filename="founder-os${demo ? "-demo" : ""}.json"` });
    }
    const csv = path.match(/^\/api\/export\/(\w+)\.csv$/);
    if (method === "GET" && csv && Object.hasOwn(entities, csv[1])) {
      return { status: 200, type: "text/csv", body: "﻿" + (await toCsv(db, csv[1])), headers: { "content-disposition": `attachment; filename="${csv[1]}.csv"` } };
    }
    if (method === "POST" && path === "/api/import/contacts") {
      const { rows } = await readJson();
      await backup("before-contact-import");
      return json(200, await importContacts(db, rows));
    }
    if (method === "POST" && path === "/api/import") {
      const dump = await readJson();
      await backup("before-import");
      await importAll(db, dump);
      return json(200, { ok: true });
    }
    const record = path.match(/^\/api\/(\w+)(?:\/(\d+))?$/);
    if (record && Object.hasOwn(entities, record[1])) {
      const [, name, id] = record;
      if (method === "POST" && !id) return json(201, { id: await save(db, name, await readJson()) });
      if (method === "PUT" && id) return json(200, { id: await save(db, name, await readJson(), Number(id)) });
      if (method === "DELETE" && id) {
        await remove(db, name, Number(id));
        return json(200, { ok: true });
      }
    }
    return json(404, { error: "Not found." });
  } catch (e) {
    if (e instanceof ValidationError) return json(400, { error: e.message });
    console.error(e);
    return json(500, { error: "Something went wrong. See the terminal." });
  }
}
