import { handle, MAX_BODY, securityHeaders } from "../../src/app.js";
import { ensureSchema, ValidationError } from "../../src/db.js";
import { authenticate } from "./access.js";
import { d1Adapter } from "./d1.js";

const ready = new WeakMap(); // schema check runs once per database binding per isolate, not per request
const prepared = (binding, db) => {
  if (!ready.has(binding)) ready.set(binding, ensureSchema(db).catch((e) => (ready.delete(binding), Promise.reject(e))));
  return ready.get(binding);
};

const plain = (status, message) =>
  new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", ...securityHeaders } });

export default {
  async fetch(request, env, _ctx, keys) {
    const auth = await authenticate(request, env, keys);
    if (!auth.ok) return plain(auth.status, auth.message);
    const url = new URL(request.url);
    const db = d1Adapter(env.DB);
    try {
      await prepared(env.DB, db);
    } catch (e) {
      console.error(e);
      return plain(500, "The database is not ready.");
    }
    const result = await handle(
      {
        method: request.method,
        path: url.pathname,
        origin: request.headers.get("origin"),
        trusted: url.origin,
        contentType: request.headers.get("content-type"),
        body: async () => {
          if (Number(request.headers.get("content-length")) > MAX_BODY) throw new ValidationError("Request too large.");
          const text = await request.text();
          if (text.length > MAX_BODY) throw new ValidationError("Request too large.");
          return text;
        },
      },
      {
        db,
        // Backups on Cloudflare are D1 Time Travel; the in-app JSON export is the off-platform copy.
        asset: async (path) => {
          const res = await env.ASSETS.fetch(new Request(new URL(path, url)));
          return res.ok ? res.text() : null;
        },
      },
    );
    return new Response(result.body, {
      status: result.status,
      headers: {
        "content-type": `${result.type}; charset=utf-8`,
        "strict-transport-security": "max-age=31536000",
        ...securityHeaders,
        ...result.headers,
      },
    });
  },
};
