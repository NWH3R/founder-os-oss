// MOCKED: every outside service is simulated with answers shaped like its official documentation. These tests prove
// this code's logic. They do not prove that a real account at any of these services works.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, test } from "node:test";
import { connectPrompt, destinations, eventTypes, promptTools, sources } from "../public/integrations.js";
import { handle } from "../src/app.js";
import { deliver, fetchSource, hmac } from "../src/connectors.js";
import { exportAll, importAll, list, save } from "../src/db.js";
import { createVault, eventsFor, seedDemoIntegration, syncAll } from "../src/integrations.js";
import { openDb } from "../src/node-db.js";

const SECRET = Buffer.alloc(32, 7).toString("base64");
const KEY = "test-key-that-must-never-leak";
const answer = (body, status = 200, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

/** A stand-in for fetch: answers by address, and records every request. */
function network(routes) {
  const calls = [];
  const net = async (url, options) => {
    calls.push({ url: String(url), ...options });
    const hit = Object.entries(routes).find(([part]) => String(url).includes(part));
    if (!hit) throw new Error(`unexpected address ${url}`);
    const value = typeof hit[1] === "function" ? hit[1](calls.length, options) : hit[1];
    return value instanceof Response ? value : answer(value);
  };
  return { net, calls };
}

const iso = "2026-12-20T10:00:00Z";
const cases = {
  app: [{ url: "https://app.example/api/founder-os" }, { "app.example": { version: 1, currency: "USD", metrics: { active_now: 3, mrr_cents: 120050, churn_pct: 2.5, broken: "12", nothing: null }, people: [{ name: "Ada", email: "ada@example.com", last_seen_at: iso, password: "x" }], events: [{ at: iso, type: "signup", text: "Hi" }] } }, { active_now: 3, mrr_cents: 120050, churn_pct: 2.5 }],
  stripe: [{}, { "/v1/subscriptions": { has_more: false, data: [
    { id: "sub_1", items: { data: [{ quantity: 2, price: { unit_amount: 1000, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } } }] } },
    { id: "sub_2", items: { data: [{ quantity: 1, price: { unit_amount: 12000, currency: "usd", recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } } }] } },
    { id: "sub_3", items: { data: [{ quantity: 1, price: { unit_amount: 3000, currency: "eur", recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } } }, { price: { unit_amount: null, currency: "eur", recurring: { interval: "month", usage_type: "metered" } } }] } }] } }, { mrr_usd: 3000, mrr_eur: 1000, active: 3, unpriced: 1 }],
  polar: [{}, { "/v1/metrics/": { periods: [{ monthly_recurring_revenue: 1, active_subscriptions: 1 }, { monthly_recurring_revenue: 9900, active_subscriptions: 4 }], totals: { revenue: 25000, orders: 6 } } }, { mrr: 9900, revenue_30d: 25000, active: 4, orders_30d: 6 }],
  lemonsqueezy: [{}, { "/v1/stores": { data: [{ attributes: { thirty_day_revenue: 100, total_revenue: 900, thirty_day_sales: 2 } }, { attributes: { thirty_day_revenue: 50, total_revenue: 100, thirty_day_sales: 1 } }] }, "/v1/subscriptions": { meta: { page: { total: 7 } } } }, { revenue_30d: 150, revenue_total: 1000, sales_30d: 3, active: 7 }],
  paddle: [{}, { "status=active": { meta: { pagination: { estimated_total: 5 } } }, "status=trialing": { meta: { pagination: { estimated_total: 2 } } }, "status=past_due": { meta: { pagination: { estimated_total: 0 } } } }, { active: 5, trialing: 2, past_due: 0 }],
  revenuecat: [{ project: "proj1" }, { "/v2/projects/proj1/metrics/overview": { currency: "EUR", metrics: [{ id: "mrr", name: "MRR", unit: "$", value: 12.5 }, { id: "active_trials", name: "Active Trials", unit: "#", value: 8 }] } }, { mrr: 1250, active_trials: 8 }],
  posthog: [{ region: "eu", project: "12" }, { "eu.posthog.com/api/projects/12/query/": (_n, o) => ({ results: o.body.includes("uniqIf") ? [[4, 40, 200]] : [["Ada", "ada@example.com", iso]] }) }, { active_now: 4, active_24h: 40, active_7d: 200 }],
  plausible: [{ site: "a.example" }, { "/realtime/visitors": "21", "/api/v2/query": (_n, o) => ({ results: [{ metrics: o.body.includes('"7d"') ? [70, 90] : [300, 500] }] }) }, { active_now: 21, visitors_7d: 70, visitors_30d: 300, views_30d: 500 }],
  umami: [{ site: "id" }, { "/active": { visitors: 5 }, "/stats": { visitors: { value: 80, prev: 1 }, pageviews: 200 } }, { active_now: 5, visitors_30d: 80, views_30d: 200 }],
  fathom: [{ site: "ABC" }, { "/v1/current_visitors": { total: 9 } }, { active_now: 9 }],
  clerk: [{}, { "count?last_active_at_after": { total_count: 12 }, "/users/count": { total_count: 50 }, "/v1/users?": [{ first_name: "Ada", last_name: "E", primary_email_address_id: "2", email_addresses: [{ id: "1", email_address: "old@example.com" }, { id: "2", email_address: "ada@example.com" }], last_active_at: 1766224800000, created_at: 1766224800000 }] }, { users_total: 50, active_7d: 12 }],
  intercom: [{}, { "/contacts": { total_count: 3, data: [{ name: "Ada", email: "ada@example.com", role: "user", last_seen_at: 1766224800 }] } }, { contacts: 3 }],
  github: [{ repo: "a/b" }, { "/commits": [{ commit: { message: "Fix\n\nbody", committer: { date: iso } } }], "/repos/a/b": { size: 3, stargazers_count: 10, forks_count: 2, open_issues_count: 1 } }, { stars: 10, forks: 2, issues: 1 }],
  npm: [{ package: "@a/b" }, { "last-day": { downloads: 1 }, "last-week": { downloads: 7 }, "last-month": { downloads: 30 } }, { downloads_1d: 1, downloads_7d: 7, downloads_30d: 30 }],
  vercel: [{ team: "team_1" }, { "/v7/deployments?limit=20&teamId=team_1": { deployments: [{ name: "site", readyState: "ERROR", created: 1766224800000, target: "production" }, { name: "site", readyState: "BUILDING", created: 1766224800000 }] } }, { failed: 1, building: 1 }],
  sentry: [{ org: "acme" }, { "/organizations/acme/issues/": [{ title: "TypeError", level: "error", lastSeen: iso }] }, { unresolved: 1 }],
  linear: [{}, { "/graphql": { data: { issues: { nodes: [{ identifier: "A-1", title: "Fix", updatedAt: iso, state: { name: "Todo" } }] } } } }, { open: 1 }],
  uptimerobot: [{}, { "/v3/monitors": { data: [{ status: "UP" }, { status: "LOOKS_DOWN" }, { status: "DOWN" }, { status: "PAUSED" }] } }, { up: 1, down: 2 }],
  betterstack: [{}, { "/api/v2/monitors": { data: [{ attributes: { status: "up" } }, { attributes: { status: "down" } }, { attributes: { status: "paused" } }] } }, { up: 1, down: 1 }],
  resend: [{}, { "/emails": { data: [{ last_event: "delivered", created_at: "2026-04-03 22:13:42.674981+00", subject: "Hello", to: ["private@example.com"] }, { last_event: "bounced", subject: "Hi" }] } }, { sent: 2, bounced: 1, complained: 0 }],
  brevo: [{}, { "/v3/contacts": { count: 44, contacts: [] } }, { contacts: 44 }],
  mailchimp: [{ key: `${KEY}-us21` }, { "us21.api.mailchimp.com/3.0/lists": { lists: [{ stats: { member_count: 5, unsubscribe_count: 1 } }, { stats: { member_count: 6, unsubscribe_count: 0 } }] } }, { subscribers: 11, unsubscribed: 1, audiences: 2 }],
  kit: [{}, { "/v4/subscribers": { pagination: { total_count: 20 }, subscribers: [{ first_name: "Ada", email_address: "ada@example.com", state: "active", created_at: iso }] } }, { subscribers: 20 }],
  beehiiv: [{}, { "/v2/publications": { data: [{ name: "News", stats: { active_subscriptions: 300 } }] } }, { subscribers_0: 300 }],
  mailerlite: [{}, { "/api/subscribers?limit=0": { total: 100 } }, { subscribers: 100 }],
  hubspot: [{}, { "/contacts/search": { total: 9, results: [{ properties: { firstname: "Ada", lastname: "E", email: "ada@example.com", createdate: iso } }] } }, { contacts: 9 }],
  pipedrive: [{}, { "/api/v2/persons": { data: [{ name: "Ada", emails: [{ value: "b@example.com", primary: false }, { value: "ada@example.com", primary: true }], add_time: iso }] } }, { people: 1 }],
  calcom: [{}, { "/v2/bookings": { data: [{ title: "Intro", start: iso, attendees: [{ name: "Ada", email: "ada@example.com" }] }] } }, { upcoming: 1 }],
  calendly: [{}, { "/users/me": { resource: { uri: "https://api.calendly.com/users/U" } }, "/scheduled_events": { collection: [{ name: "Intro", start_time: iso }] } }, { upcoming: 1 }],
  typeform: [{ form: "f1" }, { "/forms/f1/responses": { total_items: 4, items: [{ submitted_at: iso, answers: ["private"] }] } }, { responses: 4 }],
  tally: [{}, { "/forms": { items: [{ numberOfSubmissions: 3 }, { numberOfSubmissions: 4 }] } }, { submissions: 7, forms: 2 }],
};

describe("sources (mocked services)", () => {
  test("every source in the catalogue is covered here", () => assert.deepEqual(Object.keys(cases).sort(), Object.keys(sources).sort()));
  for (const [kind, [fields, routes, expected]] of Object.entries(cases)) {
    test(kind, async () => {
      const { net, calls } = network(routes);
      const result = await fetchSource(kind, { key: KEY, ...fields }, net);
      assert.deepEqual(Object.fromEntries(result.metrics.map((m) => [m.key, m.value])), expected);
      assert.ok(result.metrics.every((m) => m.label && /^(count|pct|[a-z]{3})$/.test(m.unit)));
      for (const p of result.people) assert.deepEqual(Object.keys(p), ["name", "email", "plan", "status", "last_seen_at", "created_at", ...(kind === "app" ? ["id"] : [])]);
      if (result.people.length) assert.equal(result.people[0].email, "ada@example.com");
      assert.doesNotMatch(JSON.stringify(result), /private|password|test-key/);
      for (const c of calls) {
        assert.match(c.url, /^https:/);
        assert.equal(c.redirect, "manual");
        assert.ok(!c.url.includes(KEY), "the key must not be in the address");
        if (kind !== "npm") assert.ok(JSON.stringify(c.headers).includes(KEY), "the key is sent as a header");
      }
    });
  }
  test("Stripe follows pages and refuses to report a partial sum", async () => {
    const sub = { id: "sub_1", items: { data: [{ price: { unit_amount: 100, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] } };
    const two = network({ starting_after: { has_more: false, data: [sub] }, subscriptions: { has_more: true, data: [sub] } });
    assert.equal((await fetchSource("stripe", { key: KEY }, two.net)).metrics[0].value, 200);
    await assert.rejects(fetchSource("stripe", { key: KEY }, network({ subscriptions: { has_more: true, data: [sub] } }).net), /too many/);
  });
});

describe("requests to other services", () => {
  const url = "https://app.example/api/founder-os";
  const app = (value, address = url) => fetchSource("app", { url: address, key: KEY }, network({ "": value }).net);
  test("refuses unsafe addresses before sending the key", async () => {
    for (const bad of ["http://app.example/x", "ftp://app.example", "file:///c:/x", "https://user:pass@app.example/", "nonsense", "http://localhost.evil.example/", "http://169.254.169.254/latest"]) {
      const { net, calls } = network({ "": {} });
      await assert.rejects(fetchSource("app", { url: bad, key: KEY }, net), { name: "Error" }, bad);
      assert.equal(calls.length, 0, bad);
    }
  });
  test("explains failures without revealing the address", async () => {
    await assert.rejects(app(answer("", 302, { location: "https://evil.example" })), /redirects/);
    await assert.rejects(app(answer("", 401)), /key was refused/);
    await assert.rejects(app(answer("", 404)), /Not found/);
    await assert.rejects(app(answer("<html>")), /other than JSON/);
    await assert.rejects(app({ hello: 1 }), /not in the Founder OS format/);
    await assert.rejects(app(answer("x".repeat(1_100_000))), /too large/);
    await assert.rejects(app({ version: 1, metrics: {} }), /without any figures/);
    await assert.rejects(fetchSource("app", { url, key: KEY }, async () => { throw new Error(`secret ${url}`); }), (e) => !e.message.includes("app.example"));
  });
  test("keeps only well-formed actions", async () => {
    const good = { id: "user.suspend", label: "Suspend", target: "person", danger: true, fields: [{ name: "days", type: "number" }, { name: "Bad Name" }] };
    const { actions, people } = await app({ version: 1, metrics: { a: 1 }, actions: [good, { id: "BAD", target: "person" }, { id: "x", target: "server" }, null, "x"], people: [{ id: 7, actions: ["user.suspend", "<b>"] }] });
    assert.deepEqual(actions, [{ id: "user.suspend", label: "Suspend", target: "person", description: "", danger: true, fields: [{ name: "days", label: "days", type: "number", optional: false, options: [] }] }]);
    assert.deepEqual([people[0].id, people[0].actions], ["7", ["user.suspend"]]);
  });
  test("limits what an app can send", async () => {
    const result = await app({ version: 1, metrics: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`m${i}`, i])), people: Array.from({ length: 500 }, () => ({ name: "n".repeat(900), email: "not an email" })), events: Array.from({ length: 500 }, () => ({ text: "t" })) });
    assert.deepEqual([result.metrics.length, result.people.length, result.events.length, result.people[0].name.length, result.people[0].email], [30, 100, 50, 200, ""]);
  });
});

test("the vault hides keys, and detects tampering and a wrong key", async () => {
  const vault = await createVault(SECRET);
  const sealed = await vault.seal({ key: KEY });
  assert.ok(!sealed.includes(KEY));
  assert.notEqual(sealed, await vault.seal({ key: KEY }));
  assert.deepEqual(await vault.open(sealed), { key: KEY });
  await assert.rejects(vault.open(sealed.slice(0, -6) + "AAAAA="), /cannot be read/);
  await assert.rejects((await createVault(Buffer.alloc(32, 8).toString("base64"))).open(sealed), /cannot be read/);
  await assert.rejects(createVault("c2hvcnQ="), /32 bytes/);
});

test("only the managing prompt opens the endpoint for changes", () => {
  const read = connectPrompt("Codex");
  const manage = connectPrompt("Codex", true);
  assert.match(read, /Accept no other method/);
  assert.doesNotMatch(read, /FOUNDER_OS_MANAGE_KEY/);
  for (const part of ["FOUNDER_OS_MANAGE_KEY", "request_id", "wait for my approval", "Never offer", "audit entry"]) assert.ok(manage.includes(part), part);
  assert.doesNotMatch(manage, /undefined|Accept no other method|read-only/);
});
test("prompts name the endpoint, the key and the limits for each tool", () => {
  for (const [tool, file] of Object.entries(promptTools)) {
    const text = connectPrompt(tool);
    for (const part of [file, "/api/founder-os", "FOUNDER_OS_KEY", "constant-time", "Do not deploy", '"version": 1', "Never commit"]) assert.ok(text.includes(part), `${tool}: ${part}`);
  }
});

describe("connections over the API", () => {
  let db, ctx, calls, pending;
  const call = async (method, path, body, { authorization, origin } = {}) => {
    const r = await handle({ method, path, origin, trusted: "http://localhost", contentType: "application/json", authorization, body: async () => JSON.stringify(body) }, ctx);
    await Promise.all(pending.splice(0));
    return { status: r.status, text: r.body, json: JSON.parse(r.body) };
  };
  const appBody = { version: 1, metrics: { active_now: 3 }, people: [{ name: "Secret Person", email: "person@example.com" }], events: [] };
  const connectApp = () => call("POST", "/api/integrations", { kind: "app", name: "My app", business_id: null, fields: { url: "https://app.example/x", key: KEY } });
  const connectHook = (kind, events, fields) => call("POST", "/api/integrations", { kind, name: kind, events, fields });
  beforeEach(async () => {
    db = await openDb(":memory:");
    pending = [];
    const n = network({ "app.example": appBody, "hooks.example": () => answer("", 200), "hooks.slack.com": () => answer("ok") });
    calls = n.calls;
    ctx = { db, asset: () => null, vault: await createVault(SECRET), net: n.net, later: (p) => pending.push(p), retryWait: 0 };
  });

  test("a source is checked first, stored encrypted and never sent back", async () => {
    const made = await connectApp();
    assert.equal(made.status, 201);
    assert.equal(made.json.people[0].email, "person@example.com");
    const listed = await call("GET", "/api/integrations");
    assert.equal(listed.json.items[0].days[0].active_now, 3);
    const everything = listed.text + JSON.stringify(await exportAll(db)) + JSON.stringify(await db.all("SELECT * FROM integrations")) + JSON.stringify(await db.all("SELECT * FROM integration_days"));
    assert.ok(!everything.includes(KEY), "key leaked");
    assert.ok(!everything.includes("person@example.com"), "people must not be stored");
    assert.ok(!("secret" in listed.json.items[0]));
  });
  test("a source that does not answer is not saved", async () => {
    ctx.net = network({ "": answer("", 401) }).net;
    const r = await connectApp();
    assert.equal(r.status, 400);
    assert.match(r.json.error, /key was refused/);
    assert.equal((await call("GET", "/api/integrations")).json.items.length, 0);
  });
  test("a failed update is remembered and the last figures stay", async () => {
    const { json } = await connectApp();
    ctx.net = network({ "": () => answer("", 500) }).net;
    assert.equal((await call("POST", `/api/integrations/${json.id}/sync`)).status, 400);
    await syncAll({ ...ctx });
    const [item] = (await call("GET", "/api/integrations")).json.items;
    assert.match(item.last_error, /500/);
    assert.equal(item.metrics[0].value, 3);
  });
  test("validates input, needs the vault, refuses in the demonstration and from other sites", async () => {
    const bad = async (body, why) => assert.match((await call("POST", "/api/integrations", body)).json.error, why);
    await bad({ kind: "nope" }, /Unknown integration/);
    await bad({ kind: "__proto__" }, /Unknown integration/);
    await bad({ kind: "stripe", fields: {} }, /required/);
    await bad({ kind: "stripe", fields: { key: "a\r\nX-Injected: 1" } }, /not valid/);
    await bad({ kind: "posthog", fields: { region: "evil.example/", project: "1", key: KEY } }, /allowed option/);
    await bad({ kind: "slack", events: ["deal.won"], fields: { url: "https://evil.example/x" } }, /does not belong/);
    await bad({ kind: "webhook", events: [], fields: { url: "https://hooks.example/x" } }, /at least one event/);
    await bad({ kind: "webhook", events: ["made.up"], fields: { url: "https://hooks.example/x" } }, /at least one event/);
    await bad({ kind: "github", business_id: 99, fields: { repo: "a/b" } }, /Unknown business/);
    assert.equal((await call("POST", "/api/integrations", {}, { origin: "https://evil.example" })).status, 403);
    ctx.vault = null;
    assert.match((await connectApp()).json.error, /SECRETS_KEY/);
    ctx.demo = true;
    assert.match((await connectApp()).json.error, /demonstration/);
    assert.equal(calls.length, 0);
  });
  test("changing and removing", async () => {
    const { json } = await connectApp();
    const before = (await db.all("SELECT secret, config FROM integrations"))[0];
    assert.equal((await call("PUT", `/api/integrations/${json.id}`, { name: "Renamed", business_id: null, fields: { url: "https://evil.example" } })).status, 200);
    assert.deepEqual((await db.all("SELECT secret, config FROM integrations"))[0], before);
    assert.equal((await call("GET", "/api/integrations")).json.items[0].name, "Renamed");
    assert.equal((await call("DELETE", `/api/integrations/${json.id}`)).status, 200);
    assert.equal((await db.all("SELECT * FROM integration_days")).length, 0);
    assert.equal((await call("POST", `/api/integrations/${json.id}/sync`)).status, 400);
  });
  const MANAGE = "manage-key-that-must-never-leak";
  const request_id = "3b0f5f6e-6b0b-4b7e-9d1c-0a4c1f0e2a11";
  const suspend = { action: "user.suspend", person_id: "u1", input: { days: 7 }, request_id };
  const connectManaged = (extra = {}) => call("POST", "/api/integrations", { kind: "app", fields: { url: "https://app.example/x", key: KEY, manage_key: MANAGE }, ...extra });
  const run = (id, body) => call("POST", `/api/integrations/${id}/run`, body);
  test("managing sends one request with the second key, and is written down", async () => {
    const { json: { id } } = await connectManaged();
    assert.ok(calls.every((c) => !JSON.stringify(c.headers).includes(MANAGE)), "reading never uses the management key");
    calls.length = 0;
    ctx.net = network({ "app.example": (_n, o) => (calls.push(o), { ok: true, message: "Suspended." }) }).net;
    assert.deepEqual((await run(id, suspend)).json, { ok: true, message: "Suspended." });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].headers.authorization, `Bearer ${MANAGE}`);
    assert.deepEqual(JSON.parse(calls[0].body), { version: 1, ...suspend });
    const listed = await call("GET", "/api/integrations");
    assert.deepEqual(listed.json.changes.map((c) => [c.integration_id, c.action, c.person_id, c.ok, c.message]), [[id, "user.suspend", "u1", 1, "Suspended."]]);
    assert.ok(!(listed.text + JSON.stringify(await db.all("SELECT * FROM integrations"))).includes(MANAGE));
    await call("DELETE", `/api/integrations/${id}`);
    assert.equal((await db.all("SELECT * FROM integration_actions")).length, 0);
  });
  test("a failed change is never repeated by itself, and says what is known", async () => {
    const { json: { id } } = await connectManaged();
    for (const [reply, words] of [[() => answer({ error: "Is an administrator" }, 409), /The app refused: Is an administrator/], [() => answer("", 500), /may or may not have happened/], [() => { throw new Error("lost"); }, /may or may not have happened/], [() => answer("<html>"), /may or may not have happened/], [() => answer({ ok: false, error: "No" }), /refused: No/], [() => answer("", 401), /key was refused/], [() => answer("", 302, { location: "https://evil.example" }), /redirects/]]) {
      let tries = 0;
      ctx.net = async () => { tries++; return reply(); };
      const r = await run(id, suspend);
      assert.equal(r.status, 400);
      assert.match(r.json.error, words);
      assert.equal(tries, 1);
    }
    assert.ok((await call("GET", "/api/integrations")).json.changes.every((c) => c.ok === 0));
  });
  test("managing needs its own key and valid details", async () => {
    const { json: { id } } = await connectApp();
    calls.length = 0;
    assert.match((await run(id, suspend)).json.error, /not turned on/);
    assert.match((await call("PUT", `/api/integrations/${id}`, { name: "A", fields: { manage_key: KEY } })).json.error, /different key/);
    assert.equal((await call("PUT", `/api/integrations/${id}`, { name: "A", fields: { url: "https://evil.example/x", manage_key: MANAGE } })).status, 200);
    assert.deepEqual((await call("GET", "/api/integrations")).json.items[0].config, { url: "https://app.example/x", manage: true });
    for (const bad of [{ action: "DROP TABLE" }, { action: undefined }, { person_id: 5 }, { person_id: "" }, { request_id: "1" }, { input: [] }, { input: { x: {} } }, { input: { x: "y".repeat(501) } }, { input: { "a-b": 1 } }]) assert.equal((await run(id, { ...suspend, ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await call("POST", `/api/integrations/${id}/run`, suspend, { origin: "https://evil.example" })).status, 403);
    assert.equal(calls.length, 0);
    ctx.demo = true;
    assert.match((await run(id, suspend)).json.error, /demonstration/);
  });
  test("apps name themselves, and the same address is not connected twice", async () => {
    ctx.net = network({ "": { ...appBody, app: "Shop" } }).net;
    await connectManaged();
    assert.equal((await call("GET", "/api/integrations")).json.items[0].name, "Shop");
    assert.match((await connectManaged()).json.error, /already connected as Shop/);
  });
  test("restoring a backup keeps connections", async () => {
    await connectApp();
    await importAll(db, JSON.parse(JSON.stringify(await exportAll(db))));
    assert.equal((await call("GET", "/api/integrations")).json.items.length, 1);
  });

  test("which change causes which event", () => {
    const deal = (stage) => ({ stage });
    assert.deepEqual(eventsFor("contacts", undefined, {}), ["contact.created"]);
    assert.deepEqual(eventsFor("deals", undefined, deal("won")), ["deal.created", "deal.won"]);
    assert.deepEqual(eventsFor("deals", deal("lead"), deal("lead")), []);
    assert.deepEqual(eventsFor("deals", deal("lead"), deal("lost")), ["deal.stage_changed", "deal.lost"]);
    assert.deepEqual(eventsFor("tasks", { status: "todo" }, { status: "done" }), ["task.done"]);
    assert.deepEqual(eventsFor("contacts", {}, {}), []);
    for (const e of ["contacts", "companies", "deals", "activities", "tasks"].flatMap((n) => eventsFor(n, undefined, {}))) assert.ok(eventTypes[e], e);
  });
  test("a deal reaches a signed webhook as names and amounts, and Slack as one line", async () => {
    await connectHook("webhook", ["deal.stage_changed", "deal.won"], { url: "https://hooks.example/abc", signing: "shh" });
    await connectHook("slack", ["deal.won"], { url: "https://hooks.slack.com/services/T/B/X" });
    const company = (await call("POST", "/api/companies", { name: "<!channel> & Co", status: "prospect" })).json.id;
    const deal = { title: "Big", company_id: company, stage: "lead", billing: "monthly", value: 12550 };
    const { id } = (await call("POST", "/api/deals", deal)).json;
    assert.equal(calls.length, 0, "deal.created was not asked for");
    await call("PUT", `/api/deals/${id}`, { ...deal, stage: "won" });
    assert.equal(calls.length, 3);
    const hook = calls.find((c) => c.url.includes("hooks.example"));
    const sent = JSON.parse(hook.body);
    assert.deepEqual([sent.event, sent.previous_stage, sent.record.value, sent.record.company, sent.record.title], ["deal.stage_changed", "lead", 125.5, "<!channel> & Co", "Big"]);
    assert.equal(hook.headers["x-founder-os-signature"], `sha256=${await hmac("shh", hook.body)}`);
    assert.equal(JSON.parse(calls.find((c) => c.url.includes("slack")).body).text, "Deal won: Big (&lt;!channel&gt; &amp; Co, €125.50/month)");
  });
  test("every branded service has a bundled logo image", async () => {
    const { logos } = await import("../public/logos.js");
    assert.deepEqual([...Object.keys(sources), ...Object.keys(destinations)].filter((kind) => !logos[kind]), ["app", "webhook"]);
    for (const [kind, src] of Object.entries(logos)) assert.match(src, /^data:image\/(svg\+xml|png)[,;]/, kind);
    assert.equal((await handle({ method: "GET", path: "/logos.js", trusted: true }, { asset: async () => "x" })).status, 200);
  });
  test("events of one save arrive in order, even when the first is slow or fails", async () => {
    await connectHook("webhook", ["deal.stage_changed", "deal.won"], { url: "https://hooks.example/abc" });
    const { id } = (await call("POST", "/api/deals", { title: "Big", stage: "lead", billing: "monthly", value: 1 })).json;
    for (const status of [200, 404]) {
      const arrived = [];
      ctx.net = async (_url, { body }) => {
        const { event } = JSON.parse(body);
        if (event === "deal.stage_changed") await new Promise((r) => setTimeout(r, 30));
        arrived.push(event);
        return answer("", event === "deal.stage_changed" ? status : 200);
      };
      await call("PUT", `/api/deals/${id}`, { title: "Big", stage: "lead", billing: "monthly", value: 1 });
      arrived.length = 0;
      await call("PUT", `/api/deals/${id}`, { title: "Big", stage: "won", billing: "monthly", value: 1 });
      assert.deepEqual(arrived, ["deal.stage_changed", "deal.won"]);
    }
  });
  test("a failing destination never blocks saving, is retried once and shows why", async () => {
    await connectHook("webhook", ["contact.created"], { url: "https://hooks.example/abc" });
    let tries = 0;
    ctx.net = async () => { tries++; return answer("", 500); };
    assert.equal((await call("POST", "/api/contacts", { name: "Ada", outreach: "ok" })).status, 201);
    assert.equal(tries, 2);
    assert.match((await call("GET", "/api/integrations")).json.items[0].last_error, /500/);
    ctx.net = async () => { tries++; return answer("", 404); };
    await call("POST", "/api/contacts", { name: "Bob", outreach: "ok" });
    assert.equal(tries, 3, "a permanent error is not retried");
  });
  test("a test message, and nothing leaves the demonstration", async () => {
    const { id } = (await connectHook("webhook", ["contact.created"], { url: "https://hooks.example/abc" })).json;
    assert.equal((await call("POST", `/api/integrations/${id}/test`)).status, 200);
    assert.equal(JSON.parse(calls[0].body).event, "test");
    ctx.demo = true;
    await call("POST", "/api/contacts", { name: "Ada", outreach: "ok" });
    assert.equal((await call("POST", `/api/integrations/${id}/test`)).status, 400);
    assert.equal(calls.length, 1);
  });

  describe("incoming API", () => {
    let key, keyId;
    const post = (body, k = key) => call("POST", "/api/in", body, { authorization: `Bearer ${k}` });
    beforeEach(async () => ({ key, id: keyId } = (await call("POST", "/api/integrations/key", { name: "Zapier" })).json));
    test("only a valid key is accepted, and only its hash is stored", async () => {
      assert.match(key, /^fos_in_[0-9a-f]{64}$/);
      assert.ok(!JSON.stringify(await db.all("SELECT * FROM integrations")).includes(key));
      for (const wrong of ["", "x", `fos_in_${"0".repeat(64)}`, key.slice(0, -1)]) assert.equal((await post({ type: "contact", name: "x" }, wrong)).status, 401);
      assert.equal((await call("POST", "/api/in", { type: "contact", name: "x" })).status, 401);
      assert.equal((await list(db, "contacts")).length, 0);
      await call("DELETE", `/api/integrations/${keyId}`);
      assert.equal((await post({ type: "contact", name: "x" })).status, 401);
    });
    test("adds records from plain text values", async () => {
      assert.equal((await post({ type: "contact", name: "Ada", email: "ada@example.com", company: "New Co" })).status, 201);
      assert.equal((await list(db, "companies"))[0].name, "New Co");
      assert.equal((await post({ type: "deal", data: { title: "D", company: "new co", contact_email: "ADA@example.com", value: "1,250.50" } })).status, 201);
      const [deal] = await list(db, "deals");
      assert.deepEqual([deal.value, deal.stage, deal.billing, deal.contact_id, deal.company_id], [125050, "lead", "one-off", 1, 1]);
      assert.equal((await list(db, "companies")).length, 1);
      assert.equal((await post({ type: "task", title: "Call" })).status, 201);
      assert.equal((await post({ type: "activity", summary: "Called" })).status, 201);
    });
    test("an existing contact is completed, and an opt-out is never undone", async () => {
      await save(db, "contacts", { name: "Ada", email: "ada@example.com", role: "CTO", outreach: "do not contact" });
      const r = await post({ type: "contact", name: "Ada E", email: "ADA@example.com", outreach: "ok", phone: 123 });
      assert.deepEqual([r.status, r.json.created], [200, false]);
      const [c, ...rest] = await list(db, "contacts");
      assert.deepEqual([c.name, c.role, c.phone, c.outreach, rest.length], ["Ada E", "CTO", "123", "do not contact", 0]);
    });
    test("explains bad input", async () => {
      for (const [body, why] of [[{ type: "business", name: "x" }, /type must be/], [{ type: "__proto__" }, /type must be/], [null, /type must be/], [{ type: "contact" }, /Name is required/], [{ type: "deal", title: "x", value: "abc" }, /number like/], [{ type: "deal", title: "x", contact_email: "no@example.com" }, /no contact/], [{ type: "task", title: "x", business: "None such" }, /does not exist/]]) {
        const r = await post(body);
        assert.equal(r.status, 400);
        assert.match(r.json.error, why);
      }
    });
    test("incoming records also reach destinations", async () => {
      await connectHook("webhook", ["contact.created"], { url: "https://hooks.example/abc" });
      await post({ type: "contact", name: "Ada" });
      assert.equal(calls.length, 1);
    });
  });
});

test("the demonstration shows fictional people without any request", async () => {
  const db = await openDb(":memory:");
  await seedDemoIntegration(db);
  const ctx = { db, demo: true, asset: () => null, net: () => assert.fail("no request expected") };
  const get = async (method, path) => JSON.parse((await handle({ method, path, contentType: "application/json", body: async () => "{}" }, ctx)).body);
  const { items } = await get("GET", "/api/integrations");
  assert.equal(items[0].days.length, 14);
  const live = await get("POST", `/api/integrations/${items[0].id}/sync`);
  assert.ok(live.people.length > 3 && live.people.every((p) => p.email.endsWith(".example")));
});

describe("destinations (mocked services)", () => {
  const fields = { url: "https://x.example/hook", event: "founder_os", key: "123:abc", chat: "9", user: "u" };
  const hosts = { zapier: "https://hooks.zapier.com/hooks/catch/1/a/", make: "https://hook.eu2.make.com/a", slack: "https://hooks.slack.com/services/a", discord: "https://discord.com/api/webhooks/1/a", googlechat: "https://chat.googleapis.com/v1/spaces/a" };
  for (const kind of Object.keys(destinations)) {
    test(kind, async () => {
      const { net, calls } = network({ "": () => answer("", 200) });
      await deliver(kind, { ...fields, url: hosts[kind] ?? fields.url }, { event: "deal.won", text: "Deal won: Big", record: { id: 1 } }, net);
      assert.equal(calls.length, 1);
      const body = JSON.parse(calls[0].body);
      assert.ok(JSON.stringify(body).includes("Deal won: Big"));
      assert.equal(Boolean(body.record), Boolean(destinations[kind].data), "only automation tools get the record");
      if (hosts[kind]) await assert.rejects(deliver(kind, fields, { text: "x" }, net), /does not belong/);
    });
  }
});

describe("a real local endpoint", () => {
  let server, address;
  before(async () => {
    server = createServer((req, res) => {
      const ok = req.headers.authorization === `Bearer ${KEY}`;
      if (req.url === "/moved") return res.writeHead(302, { location: "/api/founder-os" }).end();
      res.writeHead(ok ? 200 : 401, { "content-type": "application/json" }).end(ok ? JSON.stringify({ version: 1, metrics: { users_total: 2 } }) : "{}");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    address = `http://localhost:${server.address().port}`;
  });
  after(() => server.close());
  test("is read over HTTP with the real fetch", async () => {
    assert.equal((await fetchSource("app", { url: `${address}/api/founder-os`, key: KEY }, fetch)).metrics[0].value, 2);
    await assert.rejects(fetchSource("app", { url: `${address}/api/founder-os`, key: "wrong" }, fetch), /refused/);
    await assert.rejects(fetchSource("app", { url: `${address}/moved`, key: KEY }, fetch), /redirects/);
  });
});
