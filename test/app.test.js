import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { parseCsv } from "../public/csv.js";
import { addDays, businessOf, day, daysAgo, dueItems, followUps, fullDay, goalCurrent, goingQuiet, groupByDue, lastTouch, monthly, months, mrr, parseMoney, pipeline, splitNote, totals, when } from "../public/metrics.js";
import { entities } from "../public/schema.js";
import { exportAll, importAll, importContacts, list, remove, save, toCsv } from "../src/db.js";
import { openDb } from "../src/node-db.js";
import { seedDemo, seedStarter } from "../src/seed.js";
import { createApp, dataDirFor } from "../src/server.js";

describe("calculations", () => {
  const subs = [
    { business_id: 1, monthly: 1000, start_date: "2026-01-01", end_date: null },
    { business_id: 1, monthly: 500, start_date: "2026-01-01", end_date: "2026-06-01" },
    { business_id: 2, monthly: 700, start_date: "2027-01-01", end_date: null },
  ];
  test("MRR counts only contracts active on the date", async () => {
    assert.equal(mrr(subs, "2026-05-31"), 1500);
    assert.equal(mrr(subs, "2026-06-01"), 1000);
    assert.equal(mrr(subs, "2027-02-01", 2), 700);
    assert.equal(mrr(subs, "2025-12-31"), 0);
  });
  const tx = [
    { business_id: 1, kind: "revenue", amount: 900, date: "2026-12-01" },
    { business_id: 1, kind: "expense", amount: 1200, date: "2026-12-31" },
    { business_id: 2, kind: "revenue", amount: 50, date: "2026-01-01" },
  ];
  test("profit and loss by range and business", async () => {
    assert.deepEqual(totals(tx, "2026-12-01", "2026-12-31"), { revenue: 900, expenses: 1200, net: -300 });
    assert.deepEqual(totals(tx, "2026-01-01", "2026-12-31", 2), { revenue: 50, expenses: 0, net: 50 });
    assert.equal(monthly(tx, "2026-12-13").length, 12);
    assert.equal(monthly(tx, "2026-12-13").at(-1).net, -300);
  });
  test("month window crosses years", async () => {
    assert.deepEqual(months("2026-01-31", 3), ["2025-11", "2025-12", "2026-01"]);
  });
  test("goal progress comes from records", async () => {
    const data = { subscriptions: subs, transactions: tx };
    assert.equal(goalCurrent({ metric: "mrr", business_id: 1 }, data, "2026-12-13"), 1000);
    assert.equal(goalCurrent({ metric: "revenue this year", business_id: null }, data, "2026-12-13"), 950);
    assert.equal(goalCurrent({ metric: "custom", current: 42 }, data, "2026-12-13"), 42);
  });
  test("money parsing rejects ambiguous input", async () => {
    assert.equal(parseMoney("1,250.50"), 125050);
    assert.equal(parseMoney("19.9"), 1990);
    for (const bad of ["1,5", "-3", "1e3", "12.345", "", "€5"]) assert.equal(parseMoney(bad), null, bad);
  });
});

describe("storage", () => {
  test("data path defaults beside the app and can be overridden", async () => {
    const fallback = dataDirFor({});
    assert.equal(basename(fallback), "founder-os");
    assert.equal(basename(dirname(fallback)), "data");
    assert.equal(dataDirFor({ FOUNDER_OS_DATA: join("x", "y") }), resolve("x", "y"));
  });
  let dir;
  before(() => (dir = mkdtempSync(join(tmpdir(), "fos-"))));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("first run has one placeholder business and no invented figures", async () => {
    const db = await openDb(":memory:");
    await seedStarter(db);
    assert.equal((await list(db, "businesses")).length, 1);
    for (const name of Object.keys(entities).filter((n) => n !== "businesses")) assert.equal((await list(db, name)).length, 0, name);
    db.close();
  });
  test("data survives a restart", async () => {
    const file = join(dir, "a.db");
    let db = await openDb(file);
    await save(db, "ideas", { name: "Persisted", status: "new" });
    db.close();
    db = await openDb(file);
    assert.equal((await list(db, "ideas"))[0].name, "Persisted");
    db.close();
  });
  test("validation", async () => {
    const db = await openDb(":memory:");
    const ok = { date: "2026-12-13", kind: "revenue", amount: 100 };
    assert.ok(await save(db, "transactions", ok));
    for (const bad of [{ amount: -1 }, { amount: 1.5 }, { amount: "100" }, { date: "2026-02-30" }, { kind: "gift" }, { business_id: 99 }]) {
      await assert.rejects(() => save(db, "transactions", { ...ok, ...bad }), JSON.stringify(bad));
    }
    await assert.rejects(() => save(db, "subscriptions", { customer: "c", monthly: 1, start_date: "2026-02-01", end_date: "2026-01-01" }));
    db.close();
  });
  test("restoring keeps the date a record was created", async () => {
    const db = await openDb(":memory:");
    await save(db, "ideas", { name: "Old", status: entities.ideas.fields.find((x) => x.name === "status").options[0] });
    await db.run("UPDATE ideas SET created_at = '2020-01-02 03:04:05'");
    const dump = await exportAll(db);
    await importAll(db, JSON.parse(JSON.stringify(dump)));
    assert.equal((await list(db, "ideas"))[0].created_at, "2020-01-02 03:04:05");
    dump.data.ideas[0].created_at = "nonsense";
    await importAll(db, dump);
    assert.match((await list(db, "ideas"))[0].created_at, /^20\d\d-/);
  });
  test("export and restore round-trip, atomically", async () => {
    const db = await openDb(":memory:");
    await seedDemo(db, "2026-12-13");
    const dump = JSON.parse(JSON.stringify(await exportAll(db)));
    const copy = await openDb(":memory:");
    await importAll(copy, dump);
    assert.deepEqual((await exportAll(copy)).data, (await exportAll(db)).data);
    const broken = structuredClone(dump);
    broken.data.tasks[0].priority = "P9";
    await assert.rejects(() => importAll(copy, broken));
    assert.deepEqual((await exportAll(copy)).data, (await exportAll(db)).data, "failed import must not change data");
    db.close();
    copy.close();
  });
  test("CSV escapes quotes, commas and formulas", async () => {
    const db = await openDb(":memory:");
    await save(db, "ideas", { name: '=HYPERLINK("x"), y', status: "new" });
    assert.match(await toCsv(db, "ideas"), /"'=HYPERLINK\(""x""\), y"/);
    db.close();
  });
});

describe("CRM calculations", () => {
  const deals = [
    { id: 1, stage: "negotiation", value: 10_000, billing: "monthly", probability: null },
    { id: 2, stage: "proposal", value: 20_000, billing: "one-off", probability: 80 },
    { id: 3, stage: "won", value: 5_000, billing: "monthly", close_date: "2026-03-01" },
    { id: 4, stage: "won", value: 7_000, billing: "one-off", close_date: "2025-03-01" },
    { id: 5, stage: "lost", value: 9_000, billing: "monthly" },
    { id: 6, stage: "lead", value: null, billing: "monthly", business_id: 2 },
  ];
  test("pipeline separates monthly from one-off and weights by probability", async () => {
    const p = pipeline(deals, "2026-12-18");
    assert.equal(p.openCount, 3);
    assert.deepEqual(p.total, { monthly: 10_000, oneOff: 20_000 });
    assert.deepEqual(p.weighted, { monthly: 7_500, oneOff: 16_000 }); // negotiation default 75%, own 80%
    assert.deepEqual(p.wonThisYear, { monthly: 5_000, oneOff: 0, count: 1 });
    assert.equal(p.winRate, 67); // 2 won of 3 closed
    assert.equal(pipeline([], "2026-12-18").winRate, null);
    assert.equal(pipeline(deals, "2026-12-18", 2).openCount, 1);
  });
  const acts = [
    { id: 1, status: "done", date: "2026-12-01", contact_id: 7, deal_id: null },
    { id: 2, status: "done", date: "2026-12-10", contact_id: null, deal_id: 1 },
    { id: 3, status: "planned", date: "2026-12-20", contact_id: 7, deal_id: 1 },
    { id: 4, status: "planned", date: "2026-12-05", contact_id: 7, deal_id: 2 },
    { id: 5, status: "planned", date: "2026-12-18", contact_id: 7, deal_id: 2 },
  ];
  test("follow-ups are planned activities due today or earlier, oldest first", async () => {
    assert.deepEqual(followUps(acts, "2026-12-18").map((a) => a.id), [4, 5]);
  });
  test("last touch ignores planned activities", async () => {
    assert.equal(lastTouch(acts, { contactId: 7 }), "2026-12-01");
    assert.equal(lastTouch(acts, { dealId: 1 }), "2026-12-10");
    assert.equal(lastTouch(acts, { contactId: 99 }), null);
  });
  test("going quiet lists open deals with no recent contact, never-contacted first", async () => {
    const open = [
      { id: 1, stage: "negotiation", contact_id: null },
      { id: 2, stage: "proposal", contact_id: 7 },
      { id: 6, stage: "lead", contact_id: null },
      { id: 3, stage: "won", contact_id: null },
    ];
    const quiet = goingQuiet(open, acts, "2026-12-18");
    assert.deepEqual(quiet.map((q) => [q.deal.id, q.quiet]), [[6, null], [2, 17]]);
  });
});

describe("what is due", () => {
  const today = "2026-12-25"; // a Friday
  const none = { activities: [], tasks: [], leads: [], deals: [], milestones: [], decisions: [], contacts: [], companies: [] };
  test("dates read as words, with the year only when it is far away", async () => {
    assert.deepEqual(["2026-12-24", "2026-12-25", "2026-12-26", "2027-01-07", "2026-12-01", "2025-12-25", "2028-01-01"].map((d) => when(d, today)),
      ["Yesterday", "Today", "Tomorrow", "Thu 7 Jan", "Tue 1 Dec", "25 Dec 2025", "1 Jan 2028"]);
    assert.equal(fullDay(today, today), "Fri 25 Dec", "a heading names the day itself");
    assert.deepEqual(["2026-12-25", "2027-01-07", "2025-12-25"].map((d) => day(d, today)), ["25 Dec", "7 Jan", "25 Dec 2025"]);
    assert.deepEqual(["2026-12-25", "2026-12-24", "2026-12-15", "2026-11-25"].map((d) => daysAgo(d, today)), ["today", "1 day ago", "10 days ago", "30 days ago"]);
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2026-03-29", 1), "2026-03-30", "a clock change does not shift the day");
  });
  test("only records that still wait are due, soonest first, undated tasks last", async () => {
    const data = { ...none,
      activities: [{ id: 1, status: "planned", date: "2026-12-29" }, { id: 2, status: "done", date: "2026-12-20" }],
      tasks: [{ id: 3, status: "doing", due_date: null }, { id: 4, status: "todo", due_date: "2026-12-24" }, { id: 5, status: "done", due_date: "2026-12-24" }],
      leads: [{ id: 6, stage: "trial", next_date: "2026-12-27" }, { id: 7, stage: "lost", next_date: "2026-12-27" }],
      deals: [{ id: 8, stage: "proposal", close_date: "2027-01-07" }, { id: 9, stage: "won", close_date: "2026-12-01" }, { id: 10, stage: "lead", close_date: null }],
      milestones: [{ id: 11, status: "in progress", due_date: "2027-01-24" }, { id: 12, status: "dropped", due_date: "2026-12-01" }],
      decisions: [{ id: 13, review_date: "2026-12-25", outcome: null }, { id: 14, review_date: "2026-12-25", outcome: "Worked" }] };
    assert.deepEqual(dueItems(data).map((x) => x.record.id), [4, 13, 6, 1, 8, 11, 3]);
    assert.deepEqual(dueItems(data)[0], { name: "tasks", record: data.tasks[1], date: "2026-12-24" });
  });
  test("groups by how soon", async () => {
    const dates = ["2027-01-05", null, "2026-12-25", "2026-12-24", "2026-12-26", "2027-01-01", "2027-01-02", "2027-12-01"];
    assert.deepEqual(groupByDue(dates.map((date) => ({ date })), today).map((g) => [g.name, g.late, g.items.map((x) => x.date)]), [
      ["Late", true, ["2026-12-24"]], ["Today", false, ["2026-12-25"]], ["Next seven days", false, ["2026-12-26", "2027-01-01"]],
      ["January", false, ["2027-01-02", "2027-01-05"]], ["December 2027", false, ["2027-12-01"]], ["No date", false, [null]],
    ]);
    assert.equal(groupByDue([{ date: "2026-12-28" }], "2026-12-01")[0].name, "Later in December");
  });
  test("contacts and activities take the business of their deal, then of their company", async () => {
    const data = { ...none, companies: [{ id: 1, business_id: 5 }], contacts: [{ id: 2, company_id: 1 }, { id: 3, company_id: null }], deals: [{ id: 4, business_id: 6 }] };
    assert.equal(businessOf("contacts", data.contacts[0], data), 5);
    assert.equal(businessOf("contacts", data.contacts[1], data), null);
    assert.equal(businessOf("activities", { contact_id: 2, deal_id: 4 }, data), 6);
    assert.equal(businessOf("activities", { contact_id: 2, deal_id: null }, data), 5);
    assert.equal(businessOf("tasks", { business_id: 7 }, data), 7);
    assert.equal(businessOf("ideas", {}, data), null);
  });
  test("a long note keeps every word", async () => {
    assert.deepEqual(splitNote(" Pricing call \n\nWants 12 seats.\n"), { summary: "Pricing call", detail: "Wants 12 seats." });
    const long = "word ".repeat(80).trim();
    const { summary, detail } = splitNote(long);
    assert.ok(summary.length <= 200 && summary.endsWith("\u2026"));
    assert.equal(detail, long);
  });
});

describe("CSV reading", () => {
  test("quotes, doubled quotes, CRLF, BOM and semicolons", async () => {
    assert.deepEqual(parseCsv('\uFEFFName,Note\r\n"Doe, Jan","said ""hi"""\r\n\r\nB,\r\n'), [
      { Name: "Doe, Jan", Note: 'said "hi"' },
      { Name: "B", Note: "" },
    ]);
    assert.deepEqual(parseCsv("Name;Email\nA;a@x.io"), [{ Name: "A", Email: "a@x.io" }]);
    assert.deepEqual(parseCsv(""), []);
    assert.throws(() => parseCsv('Name\n"open'));
  });
});

describe("CRM storage", () => {
  test("references are validated and delete rules apply", async () => {
    const db = await openDb(":memory:");
    const company = await save(db, "companies", { name: "Acme", status: "prospect" });
    const contact = await save(db, "contacts", { name: "Ann", company_id: company, outreach: "ok", email: "Ann@Acme.io" });
    const deal = await save(db, "deals", { title: "D", stage: "lead", billing: "monthly", company_id: company, contact_id: contact });
    await save(db, "activities", { date: "2026-12-01", kind: "call", status: "done", summary: "Hi", contact_id: contact, deal_id: deal });
    await save(db, "activities", { date: "2026-12-02", kind: "note", status: "done", summary: "On deal only", deal_id: deal });
    await assert.rejects(() => save(db, "contacts", { name: "X", company_id: 999, outreach: "ok" }), /unknown/);
    await assert.rejects(() => save(db, "contacts", { name: "Dup", outreach: "ok", email: "ann@acme.IO" }), /already exists/);
    await assert.rejects(() => save(db, "contacts", { name: "Bad", outreach: "ok", email: "not-an-email" }), /valid email/);
    await assert.rejects(() => save(db, "deals", { title: "D", stage: "lead", billing: "monthly", probability: 101 }), /maximum/);
    await remove(db, "contacts", contact); // erases that person's activities, keeps the deal
    assert.deepEqual((await list(db, "activities")).map((a) => a.summary), ["On deal only"]);
    assert.equal((await list(db, "deals"))[0].contact_id, null);
    await remove(db, "companies", company); // keeps the deal, clears the link
    assert.equal((await list(db, "deals"))[0].company_id, null);
    db.close();
  });
  test("a database from before the CRM gains the new tables on open", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "fos-old-")), "old.db");
    let db = await openDb(file);
    db.raw.exec("DROP TABLE activities; DROP TABLE deals; DROP TABLE contacts; DROP TABLE companies;");
    await save(db, "ideas", { name: "Kept", status: "new" });
    db.close();
    db = await openDb(file);
    assert.equal((await list(db, "ideas"))[0].name, "Kept");
    assert.deepEqual(await list(db, "contacts"), []);
    db.close();
  });
  test("contact import adds companies, skips duplicate emails, and is all or nothing", async () => {
    const db = await openDb(":memory:");
    await save(db, "contacts", { name: "Existing", outreach: "ok", email: "e@x.io" });
    const result = await importContacts(db, [
      { Name: "Ann", Email: "a@x.io", Company: "Acme", role: "CTO" },
      { Name: "Dup", Email: "E@X.IO" },
      { name: "Bob", company: "acme" },
    ]);
    assert.deepEqual(result, { added: 2, skipped: 1 });
    assert.equal((await list(db, "companies")).length, 1);
    assert.equal((await list(db, "contacts")).find((c) => c.name === "Bob").company_id, (await list(db, "companies"))[0].id);
    await assert.rejects(() => importContacts(db, [{ name: "Fine", company: "NewCo" }, { name: "Broken", email: "nope" }]), /Row 3/);
    assert.equal((await list(db, "contacts")).length, 3, "failed import must not add anything");
    assert.equal((await list(db, "companies")).length, 1);
    await assert.rejects(() => importContacts(db, []), /No rows/);
    db.close();
  });
  test("CSV export shows names for references", async () => {
    const db = await openDb(":memory:");
    const company = await save(db, "companies", { name: "Acme", status: "customer" });
    await save(db, "contacts", { name: "Ann", company_id: company, outreach: "ok" });
    assert.match(await toCsv(db, "contacts"), /Ann,Acme,/);
    db.close();
  });
});

describe("HTTP", () => {
  let server, port, db;
  before(async () => {
    db = await openDb(":memory:");
    server = createApp(db);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    port = server.address().port;
  });
  after(() => {
    server.close();
    db.close();
  });
  const call = (method, path, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request({ port, host: "127.0.0.1", method, path, headers: { "content-type": "application/json", ...headers } }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });

  test("creates, updates, lists and deletes", async () => {
    const made = await call("POST", "/api/tasks", { title: "T", priority: "P1", status: "todo" });
    assert.equal(made.status, 201);
    const { id } = JSON.parse(made.text);
    assert.equal((await call("PUT", `/api/tasks/${id}`, { title: "T2", priority: "P2", status: "done" })).status, 200);
    assert.equal(JSON.parse((await call("GET", "/api/state")).text).data.tasks[0].title, "T2");
    assert.match((await call("GET", "/api/export/tasks.csv")).text, /T2/);
    assert.equal((await call("DELETE", `/api/tasks/${id}`)).status, 200);
    assert.equal((await call("DELETE", `/api/tasks/${id}`)).status, 400);
  });
  test("a business with records cannot be deleted", async () => {
    const id = await save(db, "businesses", { name: "B", stage: "Idea" });
    await save(db, "tasks", { title: "x", priority: "P1", status: "todo", business_id: id });
    assert.equal((await call("DELETE", `/api/businesses/${id}`)).status, 400);
  });
  test("contacts import over HTTP", async () => {
    const res = await call("POST", "/api/import/contacts", { rows: [{ name: "Via HTTP", email: "http@x.io" }] });
    assert.deepEqual(JSON.parse(res.text), { added: 1, skipped: 0 });
    assert.equal((await call("POST", "/api/import/contacts", { rows: [{ name: "" }] })).status, 400);
    assert.equal((await call("POST", "/api/import/contacts", { rows: [] }, { origin: "https://evil.example" })).status, 403);
    assert.equal((await call("GET", "/csv.js")).status, 200);
  });
  test("refuses forged and foreign requests", async () => {
    assert.equal((await call("GET", "/api/state", undefined, { host: "evil.example" })).status, 403);
    assert.equal((await call("POST", "/api/tasks", {}, { origin: "https://evil.example" })).status, 403);
    assert.equal((await call("POST", "/api/tasks", {}, { "content-type": "text/plain" })).status, 415);
  });
  test("serves every front-end file", async () => {
    for (const file of readdirSync(new URL("../public/", import.meta.url))) assert.equal((await call("GET", `/${file === "index.html" ? "" : file}`)).status, 200, file);
  });
  test("serves only listed files", async () => {
    assert.equal((await call("GET", "/")).status, 200);
    assert.equal((await call("GET", "/schema.js")).status, 200);
    for (const p of ["/../src/server.js", "/src/server.js", "/api/nothing", "/__proto__"]) assert.equal((await call("GET", p)).status, 404, p);
  });
});
