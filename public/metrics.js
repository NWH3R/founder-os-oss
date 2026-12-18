// Pure calculations, shared by the UI and tests. Money is integer cents; dates are YYYY-MM-DD.

const forBusiness = (rows, id) => (id ? rows.filter((r) => r.business_id === id) : rows);

/** Recurring value of contracts active on a date (the end date itself is no longer active). */
export function mrr(subscriptions, asOf, businessId) {
  return forBusiness(subscriptions, businessId)
    .filter((s) => s.start_date <= asOf && (!s.end_date || s.end_date > asOf))
    .reduce((sum, s) => sum + s.monthly, 0);
}

export function totals(transactions, from, to, businessId) {
  let revenue = 0;
  let expenses = 0;
  for (const t of forBusiness(transactions, businessId)) {
    if (t.date < from || t.date > to) continue;
    if (t.kind === "revenue") revenue += t.amount;
    else expenses += t.amount;
  }
  return { revenue, expenses, net: revenue - expenses };
}

/** The `count` months ending with the month of `today`, oldest first. */
export function months(today, count = 12) {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - count + i, 1)).toISOString().slice(0, 7));
}

export const monthly = (transactions, today, businessId, count = 12) =>
  months(today, count).map((month) => ({ month, ...totals(transactions, `${month}-01`, `${month}-31`, businessId) }));

export function goalCurrent(goal, data, today) {
  if (goal.metric === "custom") return goal.current ?? 0;
  if (goal.metric === "mrr") return mrr(data.subscriptions, today, goal.business_id);
  const year = totals(data.transactions, `${today.slice(0, 4)}-01-01`, today, goal.business_id);
  return goal.metric === "revenue this year" ? year.revenue : year.net;
}

/** "1,234.50" -> 123450. Returns null for anything ambiguous, so typos are never silently saved. */
export function parseMoney(text) {
  const s = String(text).trim().replaceAll(" ", "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s.replaceAll(",", "")) * 100);
}

// ---- CRM

/** Used when a deal has no probability of its own. These are guesses, not measured win rates. */
export const stageProbability = { lead: 10, qualified: 25, proposal: 50, negotiation: 75, won: 100, lost: 0 };
export const isOpen = (deal) => deal.stage !== "won" && deal.stage !== "lost";

const addValue = (sum, deal, factor = 1) => {
  const amount = Math.round((deal.value ?? 0) * factor);
  if (deal.billing === "monthly") sum.monthly += amount;
  else sum.oneOff += amount;
  return sum;
};

/** Open pipeline, weighted forecast, and results of closed deals. Monthly and one-off values are kept apart. */
export function pipeline(deals, today, businessId) {
  const mine = forBusiness(deals, businessId);
  const open = mine.filter(isOpen);
  const total = { monthly: 0, oneOff: 0 };
  const weighted = { monthly: 0, oneOff: 0 };
  for (const d of open) {
    addValue(total, d);
    addValue(weighted, d, (d.probability ?? stageProbability[d.stage]) / 100);
  }
  const won = mine.filter((d) => d.stage === "won");
  const year = `${today.slice(0, 4)}-01-01`;
  const wonThisYear = won.filter((d) => d.close_date && d.close_date >= year && d.close_date <= today);
  const closed = won.length + mine.filter((d) => d.stage === "lost").length;
  return {
    openCount: open.length,
    total,
    weighted,
    wonThisYear: wonThisYear.reduce((s, d) => addValue(s, d), { monthly: 0, oneOff: 0, count: wonThisYear.length }),
    winRate: closed ? Math.round((won.length / closed) * 100) : null,
    closed,
  };
}

/** Planned activities that are due today or earlier, oldest first. */
export const followUps = (activities, today) =>
  activities.filter((a) => a.status === "planned" && a.date <= today).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Date of the latest completed activity for a contact or a deal, or null. */
export function lastTouch(activities, { contactId, dealId }) {
  const dates = activities
    .filter((a) => a.status === "done" && ((contactId && a.contact_id === contactId) || (dealId && a.deal_id === dealId)))
    .map((a) => a.date);
  return dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null;
}

/** Open deals with no completed activity in `days` days (or ever), longest quiet first. */
export function goingQuiet(deals, activities, today, days = 14) {
  return deals
    .filter(isOpen)
    .map((deal) => {
      const last = lastTouch(activities, { dealId: deal.id, contactId: deal.contact_id });
      return { deal, last, quiet: last ? daysBetween(last, today) : null };
    })
    .filter((x) => x.quiet === null || x.quiet >= days)
    .sort((a, b) => (b.quiet ?? Infinity) - (a.quiet ?? Infinity));
}
