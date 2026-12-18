import { save } from "./db.js";
import { months } from "../public/metrics.js";

/** First run of a real database: one placeholder business to rename. No figures, goals or dates are invented. */
export async function seedStarter(db) {
  await save(db, "businesses", { name: "My first business", stage: "Idea", description: "Rename or delete this." });
}

/** Separate demo.db with obviously fictional companies and numbers. */
export async function seedDemo(db, today = new Date().toISOString().slice(0, 10)) {
  const a = await save(db, "businesses", { name: "Demo: Northwind API", stage: "Launched", description: "Fictional company." });
  const b = await save(db, "businesses", { name: "Demo: Lantern Labs", stage: "Building", description: "Fictional company." });
  const history = months(today, 12);
  for (const [i, month] of history.entries()) {
    const date = `${month}-01`;
    await save(db, "transactions", { date, business_id: a, kind: "revenue", amount: 40_000 + i * 22_000, category: "Subscriptions" });
    await save(db, "transactions", { date, business_id: a, kind: "expense", amount: 31_000 + i * 3_000, category: "Infrastructure" });
    if (i > 7) await save(db, "transactions", { date, business_id: b, kind: "expense", amount: 12_000, category: "Tools" });
    if (i % 2 === 0) await save(db, "subscriptions", { customer: `Demo customer ${i / 2 + 1}`, business_id: a, monthly: 19_900 + i * 1_000, start_date: date });
  }
  const inDays = (n) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
  await save(db, "goals", { title: "Reach €2,500 MRR", business_id: a, metric: "mrr", target: 250_000, due_date: inDays(120) });
  await save(db, "milestones", { title: "Public launch", business_id: b, due_date: inDays(30), status: "in progress" });
  await save(db, "tasks", { title: "Call three trial users", business_id: a, priority: "P1", status: "todo", due_date: inDays(1) });
  await save(db, "tasks", { title: "Write onboarding email", business_id: b, priority: "P2", status: "doing" });
  await save(db, "ideas", { name: "Demo idea: invoice checker", status: "researching", score: 62, next_step: "Five interviews" });
  await save(db, "leads", { name: "Demo contact", company: "Example GmbH", business_id: a, stage: "trial", value: 19_900, next_step: "Follow up", next_date: inDays(2) });
  const northwind = await save(db, "companies", { name: "Demo: Alder Logistics", status: "customer", business_id: a, industry: "Logistics", size: "51-200", country: "DE" });
  const acme = await save(db, "companies", { name: "Demo: Brightwave Media", status: "prospect", business_id: a, industry: "Media", size: "11-50", country: "NL" });
  const ines = await save(db, "contacts", { name: "Demo: Ines Moreau", company_id: northwind, role: "Head of Finance", email: "ines@alder.example", source: "referral", outreach: "ok" });
  const tomas = await save(db, "contacts", { name: "Demo: Tomas Weber", company_id: acme, role: "CTO", email: "tomas@brightwave.example", source: "inbound", outreach: "ok" });
  await save(db, "contacts", { name: "Demo: Opted-out person", company_id: acme, email: "optout@brightwave.example", outreach: "do not contact" });
  const renewal = await save(db, "deals", { title: "Demo: Alder expansion", company_id: northwind, contact_id: ines, business_id: a, stage: "negotiation", value: 45_000, billing: "monthly", close_date: inDays(14) });
  const pilot = await save(db, "deals", { title: "Demo: Brightwave pilot", company_id: acme, contact_id: tomas, business_id: a, stage: "proposal", value: 120_000, billing: "one-off", close_date: inDays(30) });
  await save(db, "deals", { title: "Demo: Alder first contract", company_id: northwind, contact_id: ines, business_id: a, stage: "won", value: 19_900, billing: "monthly", close_date: inDays(-60) });
  await save(db, "deals", { title: "Demo: Lost to in-house build", company_id: acme, business_id: a, stage: "lost", value: 30_000, billing: "monthly", close_date: inDays(-20), lost_reason: "Built it themselves" });
  await save(db, "activities", { date: inDays(-3), kind: "call", status: "done", summary: "Pricing call", contact_id: ines, deal_id: renewal });
  await save(db, "activities", { date: inDays(-25), kind: "email", status: "done", summary: "Sent proposal", contact_id: tomas, deal_id: pilot });
  await save(db, "activities", { date: inDays(-1), kind: "follow-up", status: "planned", summary: "Send revised quote", contact_id: ines, deal_id: renewal });
  await save(db, "activities", { date: inDays(4), kind: "meeting", status: "planned", summary: "Pilot scoping", contact_id: tomas, deal_id: pilot });
  await save(db, "decisions", { date: inDays(-30), title: "Charge annually by default", business_id: a, review_date: inDays(-1), expected: "Better cash flow" });
  await save(db, "reviews", { week_of: inDays(-7), rating: 4, wins: "Shipped billing page", priorities: "Talk to users" });
}
