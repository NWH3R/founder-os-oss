// MOCKED: D1 is simulated over node:sqlite and Cloudflare Access tokens are signed locally.
// These tests prove this code's logic. They do not prove behaviour on real D1 or real Access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import worker from "../src/index.js";

const publicDir = fileURLToPath(new URL("../../public/", import.meta.url));
const TEAM = "https://example-team.cloudflareaccess.com";
const AUD = "aud-tag-123";

/** The small part of the D1 binding API that the adapter uses. */
function fakeD1() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const prepare = (sql) => ({
    bind: (...args) => ({
      sql,
      args,
      all: async () => ({ results: raw.prepare(sql).all(...args) }),
      run: async () => {
        const r = raw.prepare(sql).run(...args);
        return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
    }),
  });
  return {
    prepare,
    batch: async (stmts) => {
      raw.exec("BEGIN");
      try {
        const out = stmts.map((s) => ({ results: raw.prepare(s.sql).all(...s.args) }));
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
const assets = {
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    try {
      return new Response(readFileSync(publicDir + (path === "/" ? "index.html" : path.slice(1)), "utf8"));
    } catch {
      return new Response("missing", { status: 404 });
    }
  },
};

const { publicKey, privateKey } = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
const localKeys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" }] });
const keys = () => localKeys;
const sign = (claims = {}, { key = privateKey, kid = "k1", iss = TEAM, aud = AUD, exp = "5m" } = {}) =>
  new SignJWT({ email: "owner@example.test", ...claims }).setProtectedHeader({ alg: "RS256", kid }).setSubject("user-1").setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);

let env;
beforeEach(() => {
  env = { DB: fakeD1(), ASSETS: assets, TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };
});
const call = async (path, { method = "GET", body, token, origin, headers = {}, base = "https://founder.example.test" } = {}) =>
  worker.fetch(
    new Request(base + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { "cf-access-jwt-assertion": token } : {}), ...(origin ? { origin } : {}), ...headers },
    }),
    env,
    {},
    keys,
  );

describe("Cloudflare Access", () => {
  test("nothing is served until Access is configured", async () => {
    delete env.TEAM_DOMAIN;
    assert.equal((await call("/", { token: await sign() })).status, 503);
    env.TEAM_DOMAIN = TEAM;
    delete env.POLICY_AUD;
    assert.equal((await call("/", { token: await sign() })).status, 503);
  });
  test("a request without a token is refused, for pages and for the API", async () => {
    for (const path of ["/", "/app.js", "/api/state"]) assert.equal((await call(path)).status, 403, path);
  });
  test("valid token is admitted", async () => {
    const res = await call("/", { token: await sign() });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Founder OS/);
    assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
  });
  test("tokens for another audience, issuer, key or time are refused", async () => {
    for (const token of [
      await sign({}, { aud: "another-app" }),
      await sign({}, { iss: "https://evil.cloudflareaccess.com" }),
      await sign({}, { key: other.privateKey }),
      await sign({}, { exp: "-1m" }),
    ]) assert.equal((await call("/api/state", { token })).status, 403);
    assert.equal((await call("/api/state", { token: "not.a.jwt" })).status, 403);
  });
  test("an email allow-list narrows who is admitted", async () => {
    env.ALLOWED_EMAILS = "Owner@Example.test, second@example.test";
    assert.equal((await call("/api/state", { token: await sign() })).status, 200);
    assert.equal((await call("/api/state", { token: await sign({ email: "stranger@example.test" }) })).status, 403);
  });
  test("the local-development bypass works only for localhost", async () => {
    env.DEV_ALLOW_LOCALHOST = "1";
    delete env.TEAM_DOMAIN;
    assert.equal((await call("/api/state", { base: "http://localhost:8787" })).status, 200);
    assert.equal((await call("/api/state", { base: "https://founder.example.test" })).status, 503);
  });
});

describe("app through the Worker", () => {
  const origin = "https://founder.example.test";
  test("creates the schema on first use and round-trips records", async () => {
    const token = await sign();
    const made = await call("/api/tasks", { method: "POST", body: { title: "From the Worker", priority: "P1", status: "todo" }, token, origin });
    assert.equal(made.status, 201);
    const state = await (await call("/api/state", { token })).json();
    assert.equal(state.data.tasks[0].title, "From the Worker");
    assert.ok(Object.keys(state.data).includes("deals"));
  });
  test("writes from another origin or without JSON are refused", async () => {
    const token = await sign();
    assert.equal((await call("/api/tasks", { method: "POST", body: {}, token, origin: "https://evil.example" })).status, 403);
    assert.equal((await call("/api/tasks", { method: "POST", token, headers: { "content-type": "text/plain" }, origin })).status, 415);
  });
  test("export then restore into a fresh database is lossless, and a bad file changes nothing", async () => {
    const token = await sign();
    const post = (path, body) => call(path, { method: "POST", body, token, origin });
    const company = (await (await post("/api/companies", { name: "Acme", status: "prospect" })).json()).id;
    const contact = (await (await post("/api/contacts", { name: "Ann", company_id: company, outreach: "ok", email: "ann@acme.io" })).json()).id;
    await post("/api/activities", { date: "2026-12-01", kind: "call", status: "done", summary: "Hi", contact_id: contact });
    const dump = await (await call("/api/export.json", { token })).json();

    const fresh = { ...env, DB: fakeD1() };
    const restore = (body) => worker.fetch(new Request(origin + "/api/import", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "cf-access-jwt-assertion": token, origin } }), fresh, {}, keys);
    assert.equal((await restore(dump)).status, 200);
    const copy = await (await worker.fetch(new Request(origin + "/api/export.json", { headers: { "cf-access-jwt-assertion": token } }), fresh, {}, keys)).json();
    assert.deepEqual(copy.data, dump.data);

    const broken = structuredClone(dump);
    broken.data.contacts[0].outreach = "maybe";
    assert.equal((await restore(broken)).status, 400);
    const after = await (await worker.fetch(new Request(origin + "/api/export.json", { headers: { "cf-access-jwt-assertion": token } }), fresh, {}, keys)).json();
    assert.deepEqual(after.data, dump.data);
  });
  test("contact CSV import is atomic and creates companies", async () => {
    const token = await sign();
    const imp = (rows) => call("/api/import/contacts", { method: "POST", body: { rows }, token, origin });
    const ok = await imp([{ Name: "A", Email: "a@x.io", Company: "NewCo" }, { Name: "B", Company: "newco" }]);
    assert.deepEqual(await ok.json(), { added: 2, skipped: 0 });
    const state = await (await call("/api/state", { token })).json();
    assert.equal(state.data.companies.length, 1);
    assert.equal((await imp([{ Name: "C" }, { Name: "D", Email: "bad" }])).status, 400);
    assert.equal((await (await call("/api/state", { token })).json()).data.contacts.length, 2);
  });
  test("unknown paths are 404 and the page is not cached", async () => {
    const token = await sign();
    assert.equal((await call("/src/db.js", { token })).status, 404);
    assert.equal((await call("/", { token })).headers.get("cache-control"), "no-store");
  });
});
