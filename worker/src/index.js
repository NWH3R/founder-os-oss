import { handle, MAX_BODY, securityHeaders } from "../../src/app.js";
import { ensureSchema, ValidationError } from "../../src/db.js";
import { createVault, syncAll } from "../../src/integrations.js";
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
  /** Hourly (see wrangler.jsonc): keeps the daily figures of connected services up to date. */
  async scheduled(_event, env, ctx) {
    if (!env.SECRETS_KEY) return;
    const db = d1Adapter(env.DB);
    await prepared(env.DB, db);
    ctx.waitUntil(syncAll({ db, vault: await createVault(env.SECRETS_KEY), net: (...args) => fetch(...args) }));
  },

  async fetch(request, env, ctx, keys) {
    const url = new URL(request.url);
    // Other tools post to /api/in with a key that handle() checks. Everything else needs the owner's sign-in.
    const incoming = request.method === "POST" && url.pathname === "/api/in" && env.TEAM_DOMAIN && env.POLICY_AUD;
    if (!incoming) {
      const auth = await authenticate(request, env, keys);
      if (!auth.ok) return plain(auth.status, auth.message);
    }
    const db = d1Adapter(env.DB);
    let vault = null;
    try {
      await prepared(env.DB, db);
      // A malformed key switches connections off, not the whole app.
      if (env.SECRETS_KEY) vault = await createVault(env.SECRETS_KEY).catch((e) => (console.error("SECRETS_KEY:", e.message), null));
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
        authorization: request.headers.get("authorization"),
        body: async () => {
          if (Number(request.headers.get("content-length")) > MAX_BODY) throw new ValidationError("Request too large.");
          const text = await request.text();
          if (text.length > MAX_BODY) throw new ValidationError("Request too large.");
          return text;
        },
      },
      {
        db,
        vault,
        later: (work) => ctx.waitUntil(work),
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
