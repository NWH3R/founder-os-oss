import { save } from "./db.js";
import { addDays, months } from "../public/metrics.js";

/** First run of a real database: one placeholder business to rename. No figures, goals or dates are invented. */
export async function seedStarter(db) {
  await save(db, "businesses", { name: "My first business", stage: "Idea", description: "Rename or delete this." });
}

/** Separate demo.db. Every company, person and figure is made up, and every page says so. */
export async function seedDemo(db, today = new Date().toISOString().slice(0, 10)) {
  const add = (name, record) => save(db, name, record);
  const inDays = (n) => addDays(today, n);

  const northwind = await add("businesses", { name: "Northwind", stage: "Launched", description: "Route planning for small delivery fleets." });
  const harbor = await add("businesses", { name: "Harbor", stage: "Launched", description: "Berth bookings for marinas." });
  const orchard = await add("businesses", { name: "Orchard", stage: "Building", description: "Stock lists for farm shops." });

  for (const [i, month] of months(today).entries()) {
    const book = (business_id, kind, amount, category) => add("transactions", { date: `${month}-01`, business_id, kind, amount, category });
    await book(northwind, "revenue", 149_400 - (11 - i) * 8_900, "Subscriptions");
    await book(northwind, "expense", 31_000 + i * 1_500, "Hosting");
    if (i > 3) await book(harbor, "revenue", 49_300 - (11 - i) * 5_100, "Subscriptions");
    if (i > 2) await book(harbor, "expense", 12_400, "Hosting");
    if (i % 4 === 2) await book(orchard, "expense", 118_000, "Contractor");
    if (i > 9) await book(orchard, "revenue", 21_100 - (11 - i) * 8_000, "Subscriptions");
  }
  for (const [customer, business_id, amount, start, end] of [
    ["Kite Couriers", northwind, 24_900, -330], ["Card customers", northwind, 54_800, -300], ["Fernhill Dental", northwind, 29_900, -240], ["Osprey Print", northwind, 19_900, -150], ["Alder Logistics", northwind, 19_900, -60],
    ["Card customers", harbor, 29_400, -210], ["Quay & Co", harbor, 19_900, -180], ["Bramble Events", harbor, 9_900, -210, -35], ["Card customers", orchard, 21_100, -45],
  ]) await add("subscriptions", { customer, business_id, monthly: amount, start_date: inDays(start), end_date: end && inDays(end) });
  await add("goals", { title: "Reach €2,500 a month", business_id: northwind, metric: "mrr", target: 250_000, due_date: inDays(120) });
  await add("goals", { title: "€15,000 revenue this year", business_id: northwind, metric: "revenue this year", target: 1_500_000, due_date: `${today.slice(0, 4)}-12-31` });

  const company = async (business_id, name, industry, size, country, person, role, email, source, status = "prospect") => {
    const company_id = await add("companies", { name, status, business_id, industry, size, country });
    return { business_id, company_id, contact_id: await add("contacts", { name: person, company_id, role, email, source, outreach: "ok" }) };
  };
  const alder = await company(northwind, "Alder Logistics", "Logistics", "51-200", "Germany", "Ines Moreau", "Head of Finance", "ines@alder.example", "referral", "customer");
  const brightwave = await company(northwind, "Brightwave Media", "Media", "11-50", "Netherlands", "Tomas Weber", "CTO", "tomas@brightwave.example", "inbound");
  const finch = await company(northwind, "Finch & Sons", "Plumbing", "11-50", "Ireland", "Dana Finch", "Managing director", "dana@finch.example", "outbound");
  const marlow = await company(harbor, "Marlow Yachts", "Charter", "1-10", "Greece", "Greta Holm", "Owner", "greta@marlow.example", "event");
  const tidewater = await company(harbor, "Tidewater", "Events", "1-10", "Portugal", "Luis Ferrer", "Events manager", "luis@tidewater.example", "referral");
  const kestrel = await company(harbor, "Kestrel Freight", "Freight", "201-1000", "Poland", "Oskar Lind", "Operations lead", "oskar@kestrel.example", "inbound");
  await add("contacts", { name: "Mara Olsen", company_id: brightwave.company_id, role: "Head of Marketing", email: "mara@brightwave.example", outreach: "do not contact" });

  /** One deal with what happened and what comes next: [days from today, type, summary, detail]. */
  const deal = async (at, title, stage, value, billing, close, steps, extra) => {
    const deal_id = await add("deals", { ...at, title, stage, value, billing, close_date: close && inDays(close), ...extra });
    for (const [n, kind, summary, detail] of steps) await add("activities", { date: inDays(n), kind, status: n < -1 ? "done" : "planned", summary, detail, contact_id: at.contact_id, deal_id });
  };
  await deal(alder, "Alder expansion", "negotiation", 45_000, "monthly", 13, [[-17, "email", "Sent proposal"], [-3, "call", "Pricing call", "Wants the yearly price for 12 more seats."], [-1, "follow-up", "Send revised quote"]]);
  await deal(brightwave, "Brightwave pilot", "proposal", 120_000, "one-off", 30, [[-25, "email", "Sent pilot proposal"], [4, "meeting", "Pilot scoping"]]);
  await deal(tidewater, "Tidewater season pass", "proposal", 240_000, "one-off", null, [[-5, "email", "Sent the season pass quote"], [12, "follow-up", "Ask for their answer"]]);
  await deal(finch, "Finch & Sons rollout", "qualified", 32_000, "monthly", null, [[-8, "call", "First call", "Six vans, planned on paper today."], [11, "meeting", "Show the driver app"]]);
  await deal(kestrel, "Kestrel Freight trial", "lead", 24_000, "monthly", null, [[-19, "call", "Trial walkthrough"]]);
  await deal(marlow, "Marlow yearly plan", "lead", 19_900, "monthly", null, [[-6, "meeting", "Met at the boat show"], [2, "email", "Follow up with Marlow"]]);
  await deal(alder, "Alder first contract", "won", 19_900, "monthly", -60, []);
  await deal(brightwave, "Brightwave newsletter tool", "lost", 30_000, "monthly", -20, [], { lost_reason: "Built it themselves" });
  await add("leads", { name: "Paula Stern", company: "Cedar Clinics", business_id: northwind, stage: "conversation", value: 15_000, next_step: "Send the clinic example", next_date: inDays(9) });
  await add("leads", { name: "Ivo Brandt", company: "Slate Architects", business_id: orchard, stage: "contacted" });

  await add("tasks", { title: "Call three trial users", business_id: northwind, priority: "P1", status: "todo", due_date: inDays(1) });
  await add("tasks", { title: "Write onboarding email", business_id: orchard, priority: "P2", status: "doing", due_date: inDays(6) });
  await add("tasks", { title: "Move to yearly invoices", business_id: harbor, priority: "P2", status: "todo", due_date: inDays(10) });
  await add("tasks", { title: "Compare support tools", business_id: harbor, priority: "P3", status: "todo" });
  await add("tasks", { title: "Renew the domain", business_id: northwind, priority: "P1", status: "done", due_date: inDays(-9) });
  await add("milestones", { title: "Public launch", business_id: orchard, due_date: inDays(30), status: "in progress", note: "Ten farm shops use it every week without help." });
  await add("milestones", { title: "First 1,000 users", business_id: northwind, due_date: inDays(75), status: "planned" });
  await add("milestones", { title: "Harbor leaves beta", business_id: harbor, due_date: inDays(-40), status: "done" });
  await add("decisions", { date: inDays(-30), title: "Charge annually by default", business_id: northwind, context: "Monthly stays available on request.", expected: "Better cash flow and fewer cancellations.", review_date: inDays(-1) });
  await add("decisions", { date: inDays(-120), title: "Drop the free plan for teams", business_id: harbor, expected: "Fewer sign-ups, more paying teams.", review_date: inDays(-60), outcome: "Sign-ups fell, and two free teams became customers." });
  await add("ideas", { name: "Invoice checker", status: "researching", score: 62, problem: "Fleet owners compare fuel invoices by hand.", next_step: "Five interviews" });
  await add("ideas", { name: "Offline mode for drivers", status: "new", score: 48, next_step: "Ask Finch & Sons" });
  await add("ideas", { name: "Partner portal", status: "parked", score: 30 });
  await add("reviews", { week_of: inDays(-7), rating: 4, wins: "Shipped the billing page\nAlder wants 12 more seats", problems: "No answer from Kestrel for two weeks", priorities: "Send the Alder quote\nTalk to three trial users" });
  await add("reviews", { week_of: inDays(-14), rating: 3, wins: "Harbor passed 300 users", learned: "Demos work better with the customer's own routes" });
}
