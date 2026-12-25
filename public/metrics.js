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

// ---- What is due, and dates in words

export const addDays = (date, n) => new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);
export const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "25 Dec", with the year when it is most of a year away. */
export function day(date, today) {
  const d = new Date(date);
  return `${d.getUTCDate()} ${monthNames[d.getUTCMonth()].slice(0, 3)}${Math.abs(daysBetween(today, date)) > 300 ? ` ${d.getUTCFullYear()}` : ""}`;
}
/** "Fri 25 Dec", or "25 Dec 2025" when it is most of a year away. */
export const fullDay = (date, today) => `${Math.abs(daysBetween(today, date)) > 300 ? "" : `${dayNames[new Date(date).getUTCDay()]} `}${day(date, today)}`;
/** The same, but "Yesterday", "Today" and "Tomorrow" in words. */
export const when = (date, today) => ["Yesterday", "Today", "Tomorrow"][daysBetween(today, date) + 1] ?? fullDay(date, today);
/** How long ago a day was: "today", "1 day ago", "10 days ago". */
export function daysAgo(date, today) {
  const days = daysBetween(date, today);
  return days < 1 ? "today" : `${days} day${days === 1 ? "" : "s"} ago`;
}

/** Per kind of record: the date on which it needs attention, and whether it still does. */
const due = {
  activities: ["date", (r) => r.status === "planned"],
  tasks: ["due_date", (r) => r.status !== "done"],
  leads: ["next_date", isOpen],
  deals: ["close_date", isOpen],
  milestones: ["due_date", (r) => r.status === "planned" || r.status === "in progress"],
  decisions: ["review_date", (r) => !r.outcome],
};
export const dueField = (name) => due[name]?.[0];
export const isWaiting = (name, record) => Boolean(due[name]?.[1](record));

/** Everything that waits for the owner, soonest first. Only tasks are listed without a date, at the end. */
export const dueItems = (data) =>
  Object.keys(due)
    .flatMap((name) => data[name].filter((r) => isWaiting(name, r)).map((record) => ({ name, record, date: record[dueField(name)] })))
    .filter((x) => x.date || x.name === "tasks")
    .sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));

/** Splits items that have a `date` into Late, Today, Next seven days, later months and No date. */
export function groupByDue(items, today) {
  const label = ({ date }) => {
    if (!date) return "No date";
    const away = daysBetween(today, date);
    if (away < 1) return away < 0 ? "Late" : "Today";
    if (away < 8) return "Next seven days";
    const month = monthNames[Number(date.slice(5, 7)) - 1];
    return date.slice(0, 7) === today.slice(0, 7) ? `Later in ${month}` : away > 300 ? `${month} ${date.slice(0, 4)}` : month;
  };
  return [...Map.groupBy(items.toSorted((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9")), label)].map(([name, group]) => ({ name, late: name === "Late", items: group }));
}

/** The business a record belongs to. Contacts and activities have none of their own: it comes from their deal or company. */
export function businessOf(name, record, data) {
  if ("business_id" in record) return record.business_id;
  const find = (table, id) => (id ? data[table].find((r) => r.id === id) : undefined);
  const contact = name === "contacts" ? record : find("contacts", record.contact_id);
  return find("deals", record.deal_id)?.business_id ?? find("companies", contact?.company_id)?.business_id ?? null;
}

/** A note becomes a one-line summary and, when there is more, the full detail. */
export function splitNote(text) {
  const [first, ...rest] = text.trim().split("\n");
  if (first.length <= 200) return { summary: first.trim(), detail: rest.join("\n").trim() };
  return { summary: `${first.slice(0, 199).trimEnd()}\u2026`, detail: text.trim() };
}
