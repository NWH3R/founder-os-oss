/* Records: how each kind looks in the list, its page and form, the history, the deal board, and the money page. */

import { personActions, presence } from "/connect.js";
import { parseCsv } from "/csv.js";
import { addDays, businessOf, day, daysAgo, daysBetween, dueField, dueItems, goalCurrent, goingQuiet, groupByDue, isOpen, isWaiting, lastTouch, monthly, monthNames, months, mrr, parseMoney, pipeline, splitNote, stageProbability, totals, when } from "/metrics.js";
import { entities } from "/schema.js";
import { $, ago, api, app, button, choice, dot, dropDraft, facts, groupList, h, icon, join, keepDraft, linkButton, money, pageBar, plural, row, say, section, sums, table, word } from "/ui.js";

const find = (name, id) => app.data[name].find((r) => r.id === id);
const nameOf = (name, id) => find(name, id)?.[entities[name].display ?? "name"];
const businessName = (name, r) => nameOf("businesses", businessOf(name, r, app.data));
const onToday = () => app.page === "today";
const optionsOf = (name, field) => entities[name].fields.find((f) => f.name === field).options;

const dated = (date) => (date ? when(date, app.today) : "");
/** A date inside a sentence: "yesterday", but "Fri 25 Dec". */
const said = (date) => dated(date).replace(/^(Today|Tomorrow|Yesterday)$/, (w) => w.toLowerCase());
const amount = (r) => (r.value ? `${money(r.value)} ${r.billing === "one-off" ? "once" : "a month"}` : "");
const lastContact = (id) => {
  const last = lastTouch(app.data.activities, { contactId: id });
  return last && daysAgo(last, app.today);
};

/** Where a record opens. On Today it opens beside the list of what is due. */
export const linkTo = (name, id) => `#${onToday() ? `today/${name}-` : `${name}/`}${id}`;
const recordLink = (name, r) => h("a", { href: linkTo(name, r.id) }, titleOf(name, r));
export const titleOf = (name, r) => (name === "reviews" ? `Week of ${day(r.week_of, app.today)}`
  : name === "transactions" ? r.category ?? word(r.kind) : r.title ?? r.name ?? r.summary ?? r.customer);

// ---- Changing records

/** Saves a change. With `text` it is confirmed at the bottom of the window, with an undo. Returns whether it worked. */
async function update(name, id, changes, text) {
  const { id: _id, created_at: _created, ...before } = find(name, id);
  const put = (record) => api("PUT", `/api/${name}/${id}`, record).then(app.refresh);
  try {
    await put({ ...before, ...changes });
    if (text) say(text, { undo: () => put(before).catch((e) => say(e.message, { bad: true })) });
    return true;
  } catch (e) {
    say(e.message, { bad: true });
  }
}
/** Done with something. On Today the next line opens, so the list can be worked through. */
async function finish(name, id, changes, text) {
  const rows = [...$("rows").querySelectorAll("a.row")];
  const at = rows.findIndex((a) => a.hash === linkTo(name, id));
  const next = rows[at + 1] ?? rows[at - 1];
  if (await update(name, id, changes, text) && onToday()) app.go(next && !app.phone.matches ? next.hash : "#today");
}
/** A closed deal gets the day it was closed. A reopened one needs a new expected date. */
const setStage = (name, id, stage) => {
  const was = isOpen(find(name, id));
  const will = isOpen({ stage });
  return (will ? update : finish)(name, id, { stage, ...(name === "deals" && was !== will && { close_date: will ? "" : app.today }) }, will ? `Moved to ${stage}.` : `Marked as ${stage}.`);
};

let fresh = {}; // values for the next new record, and the page to go back to
export function openNew(name, values = {}, back) {
  const hash = linkTo(name, "new");
  fresh = { hash, values, back };
  app.go(hash);
}

// ---- The list

const activityIcon = { call: "call", email: "email", meeting: "people", note: "note", "follow-up": "clock" };

/** What a deal is waiting for: its next planned activity, or how long it has been quiet. */
const planned = (test) => app.data.activities.filter((a) => a.status === "planned" && test(a)).sort((a, b) => a.date.localeCompare(b.date));
function nextLine(deal) {
  const [next] = planned((a) => a.deal_id === deal.id);
  if (next) return next.date < app.today ? { sub: `Late: ${next.summary}`, subLate: true } : { sub: `${next.summary}, ${said(next.date)}` };
  const [still] = goingQuiet([deal], app.data.activities, app.today);
  return { sub: join("No next step", still && (still.quiet === null ? "never contacted" : `quiet for ${still.quiet} days`)) };
}
const progress = (goal) => {
  const current = goalCurrent(goal, app.data, app.today);
  return { current, pct: goal.target ? Math.max(0, Math.min(100, Math.round((current / goal.target) * 100))) : 0 };
};

/** One line per kind of record. Without `side`, the right shows the business and the date that matters. */
const lines = {
  activities(r) {
    const contact = find("contacts", r.contact_id);
    return { mark: activityIcon[r.kind], sub: join(contact?.name, nameOf("companies", contact?.company_id)) || nameOf("deals", r.deal_id) || word(r.kind) };
  },
  tasks: (r) => ({ mark: r.status === "done" ? "done" : "task", sub: join(onToday() && "Task", r.priority, r.status === "doing" && "doing") }),
  milestones: (r) => ({ mark: "milestone", sub: onToday() ? "Milestone" : word(r.status) }),
  decisions: (r) => ({ mark: "decision", sub: onToday() ? "Decision to review" : `Decided ${said(r.date)}` }),
  leads: (r) => (onToday() ? { mark: "person", title: r.next_step ?? r.name, sub: join(r.next_step && r.name, r.company) || "Lead" }
    : { mark: "person", sub: join(r.company, r.next_step), side: [amount(r), dated(r.next_date)] }),
  deals: (r) => (onToday() ? { mark: "deal", sub: join(nameOf("contacts", r.contact_id), nameOf("companies", r.company_id)) || "Deal closes" }
    : isOpen(r) ? { mark: "deal", ...nextLine(r), side: [amount(r), businessName("deals", r)] }
      : { mark: "deal", sub: r.stage === "lost" && r.lost_reason ? r.lost_reason : nameOf("companies", r.company_id), side: [amount(r), dated(r.close_date)] }),
  companies: (r) => ({ mark: "company", sub: join(r.industry, r.size && `${r.size} people`, r.country), side: [businessName("companies", r), sums(pipeline(app.data.deals.filter((d) => d.company_id === r.id), app.today).total)] }),
  contacts: (r) => ({ mark: presence(r.email).some((x) => x.on) ? dot() : "person", sub: join(r.role, nameOf("companies", r.company_id)), side: [businessName("contacts", r), word(lastContact(r.id) ?? "not contacted")] }),
  transactions: (r) => ({ mark: r.kind === "revenue" ? "in" : "out", sub: join(businessName("transactions", r), r.note), side: [money(r.kind === "revenue" ? r.amount : -r.amount), day(r.date, app.today)] }),
  subscriptions: (r) => ({ mark: "repeat", sub: businessName("subscriptions", r), side: [`${money(r.monthly)} a month`, r.end_date ? `Until ${day(r.end_date, app.today)}` : word(began(r))] }),
  goals: (r) => ({ mark: "goal", sub: `${money(progress(r).current)} of ${money(r.target)}`, side: [`${progress(r).pct}%`, dated(r.due_date)] }),
  ideas: (r) => ({ mark: "idea", sub: r.next_step, side: [r.score !== null && `${r.score} of 100`] }),
  reviews: (r) => ({ mark: "review", sub: r.wins?.split("\n")[0], side: [r.rating && `${r.rating} of 5`] }),
  businesses: (r) => ({ mark: "company", sub: r.stage, side: [money(mrr(app.data.subscriptions, app.today, r.id)), "a month"] }),
};
export function line(name, r, over) {
  const { mark, ...rest } = lines[name](r);
  const date = r[dueField(name)];
  return row({ href: linkTo(name, r.id), mark: typeof mark === "string" ? icon(mark) : mark, title: titleOf(name, r), side: [businessName(name, r), dated(date)],
    late: !rest.side && isWaiting(name, r) && date && date < app.today, ...rest, ...over });
}

const by = (field, order) => (rows) => order.map((value) => ({ name: word(value), items: rows.filter((r) => r[field] === value) }));
/** What still waits, by date, and then what is finished. */
const waiting = (name, ...finished) => (rows) => [
  ...groupByDue(rows.filter((r) => isWaiting(name, r)).map((r) => ({ r, date: r[dueField(name)] })), app.today).map((g) => ({ ...g, items: g.items.map((x) => x.r) })),
  ...finished.map(([label, test]) => ({ name: label, items: rows.filter(test) }))];
const groups = {
  activities: waiting("activities", ["Done", (r) => r.status === "done"]),
  tasks: waiting("tasks", ["Done", (r) => r.status === "done"]),
  milestones: waiting("milestones", ["Done", (r) => r.status === "done"], ["Dropped", (r) => r.status === "dropped"]),
  decisions: waiting("decisions", ["Reviewed", (r) => r.outcome]),
  deals: by("stage", ["negotiation", "proposal", "qualified", "lead", "won", "lost"]),
  leads: by("stage", ["proposal", "trial", "conversation", "contacted", "lead", "won", "lost"]),
  companies: by("status", ["customer", "prospect", "partner", "former customer", "not a fit"]),
  contacts: (rows) => [{ name: "People", items: rows.filter((r) => r.outreach === "ok") }, { name: "Do not contact", items: rows.filter((r) => r.outreach !== "ok") }],
  ideas: by("status", optionsOf("ideas", "status")),
  subscriptions: (rows) => [
    { name: "Active", items: rows.filter((r) => r.start_date <= app.today && !(r.end_date && r.end_date <= app.today)) },
    { name: "Not started", items: rows.filter((r) => r.start_date > app.today) },
    { name: "Ended", items: rows.filter((r) => r.end_date && r.end_date <= app.today && r.start_date <= app.today) }],
  transactions: (rows) => [...Map.groupBy(rows, (r) => r.date.slice(0, 7))].map(([month, items]) => ({ name: monthName(month), sum: money(totals(items, "", "9").net), items })),
};
const monthName = (month) => `${monthNames[Number(month.slice(5)) - 1]}${month.slice(0, 4) === app.today.slice(0, 4) ? "" : ` ${month.slice(0, 4)}`}`;

/** These do not belong to one business, so the choice in the sidebar does not change them. */
export const everywhere = ["ideas", "reviews", "businesses"];
const inBusiness = (name, r) => !app.filter || everywhere.includes(name) || businessOf(name, r, app.data) === app.filter;
const wordsIn = (name, r) => entities[name].fields.map((f) => (f.type === "ref" ? nameOf(f.to, r[f.name]) : f.type === "business" ? nameOf("businesses", r[f.name]) : f.type === "money" ? money(r[f.name]) : r[f.name]) ?? "").join(" ").toLowerCase();

/** Everything that needs attention, by date. */
export const dueGroups = () => groupByDue(dueItems(app.data).filter((x) => inBusiness(x.name, x.record)), app.today).map((g) => ({ ...g, items: g.items.map((x) => line(x.name, x.record)) }));
export const openDeals = () => pipeline(app.data.deals, app.today, app.filter);

/** The short text beside the title of a list. */
export const listNote = (name) => {
  if (name === "deals") return sums(openDeals().total);
  if (name === "subscriptions") return `${money(mrr(app.data.subscriptions, app.today, app.filter))} a month`;
  return "";
};
export function recordRows(name) {
  const rows = app.data[name].filter((r) => inBusiness(name, r) && wordsIn(name, r).includes(app.query.trim().toLowerCase()));
  const shown = groups[name]?.(rows) ?? [{ items: rows }];
  return [
    name === "transactions" && rows.length > 0 && !app.query && h("ul", {}, h("li", {}, row({ href: "#transactions/overview", mark: icon("review"), title: "Profit and loss", sub: "Last 12 months", side: [money(lastYear().net), "net"] }))),
    groupList(shown.map((g) => ({ ...g, items: g.items.map((r) => line(name, r)) }))),
    !rows.length && h("p", { class: "none" }, app.query ? "No matches." : `No ${entities[name].title.toLowerCase()} yet.`),
    (rows.length > 0 || name === "contacts") && foot(name),
  ];
}

const importHelp = "Import reads a CSV with a header row and the columns Name, Company, Role, Email, Phone, Source, Outreach and Note. A new company name creates the company.";
function foot(name) {
  const picker = h("input", { type: "file", accept: ".csv,text/csv", hidden: true, "aria-label": "Import contacts from CSV", onchange: importContacts });
  return h("footer", {}, h("p", {}, h("a", { href: `/api/export/${name}.csv` }, "Export as CSV"), name === "contacts" && [picker, button("Import CSV", () => picker.click(), { look: "plain" })]),
    h("p", {}, entities[name].note), name === "contacts" && h("p", {}, importHelp));
}
async function importContacts(event) {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    const rows = parseCsv(await file.text());
    if (!rows.length) throw new Error("The file has no rows.");
    if (!confirm(`Import ${rows.length} rows as contacts? Rows whose email already exists are skipped. A backup is saved first.`)) return;
    const { added, skipped } = await api("POST", "/api/import/contacts", { rows });
    await app.refresh();
    say(`Added ${added}, skipped ${skipped} that already existed.`);
  } catch (e) {
    say(e.message, { bad: true });
  }
}

/** What an empty list is for, shown beside it. */
const purpose = {
  deals: "Company, amount and next step. The next step shows up in Today on its day.",
  activities: "Calls, emails, meetings and notes. Plan one, and it shows up in Today on its day.",
  leads: "A plain list of people you might sell to, separate from deals.",
  companies: "The companies you sell to or work with.",
  contacts: "The people you talk to. With your app connected, you also see when they are using it.",
  transactions: "Revenue and expenses of each business make the profit and loss.",
  subscriptions: "What each customer pays every month. Together they are your monthly recurring revenue.",
  goals: "A target for revenue, profit or monthly recurring revenue. Progress comes from your records.",
  milestones: "The dates that matter, such as a launch. They show up in Today when they are near.",
  tasks: "What needs doing. Tasks with a date show up in Today.",
  ideas: "Ideas worth keeping, with a score, the evidence so far and the next step.",
  decisions: "What you decided, why, and what you expect. Set a review date to check later whether it worked.",
  reviews: "Once a week: what went well, what did not, and what comes next.",
  businesses: "Each business gets its own figures, and the sidebar can show one at a time.",
};
export const emptyPage = (name) => [pageBar([entities[name].title]), h("div", { class: "body" }, h("div", {},
  h("h1", {}, app.data[name].length ? `No ${entities[name].title.toLowerCase()} for ${nameOf("businesses", app.filter)}` : `Add your first ${entities[name].one}`), h("p", { class: "why" }, purpose[name]),
  h("div", { class: "acts" }, button(`New ${entities[name].one}`, () => openNew(name), { look: "main", icon: "plus" }))))];

// ---- A record's page

const doneButton = (name, r, changes) => button("Mark done", () => finish(name, r.id, changes, "Marked done."), { look: "main", icon: "check" });
/** Puts something off: until tomorrow when it is due, otherwise by a week. */
function moveButton(name, r) {
  const field = dueField(name);
  const ahead = r[field] > app.today;
  const date = ahead ? addDays(r[field], 7) : addDays(app.today, 1);
  return button(ahead ? "Move a week" : "Move to tomorrow", () => update(name, r.id, { [field]: date }, `Moved to ${said(date)}.`));
}
const emailButton = (contact, look) => contact?.email && contact.outreach === "ok" && linkButton("Email", `mailto:${contact.email}`, "email", look);
const planButton = (values, look) => button("Plan a next step", () => openNew("activities", { status: "planned", kind: "follow-up", date: addDays(app.today, 1), ...values }, location.hash), { look });

const nowIn = (contact) => presence(contact?.email).find((x) => x.on);
const usingNow = (contact) => nowIn(contact) && ` ${contact.name} is using ${nowIn(contact).item.name} right now.`;
const doNotContact = (contact) => contact?.outreach === "do not contact" && h("p", { class: "late" }, `${contact.name} asked not to be contacted.`);

/** The open stages side by side. Moving a deal there is one click. */
const stages = (name, r) => choice(`Stage of ${titleOf(name, r)}`, optionsOf(name, "stage").filter((stage) => isOpen({ stage })).map((s) => [s, word(s)]), r.stage, (stage) => setStage(name, r.id, stage));
const closeButtons = (name, r) => isOpen(r) && [button("Won", () => setStage(name, r.id, "won"), { look: "main", icon: "check" }), button("Lost", () => setStage(name, r.id, "lost"))];
const dealLine = (d) => join(amount(d), d.close_date && `${!isOpen(d) ? d.stage : d.close_date < app.today ? "expected" : "closes"} ${said(d.close_date)}`);
const began = (r) => `${r.start_date > app.today ? "from" : "since"} ${day(r.start_date, app.today)}`;
const sentence = (text) => text && `${text[0].toUpperCase()}${text.slice(1)}.`;

/** What each page says and offers. `main` comes before the long texts of the record, `after` follows them. */
const pages = {
  activities(r) {
    const contact = find("contacts", r.contact_id);
    const deal = find("deals", r.deal_id);
    const waits = r.status === "planned";
    return {
      type: word(r.kind),
      why: [waits ? `${r.date > app.today ? "Planned for" : "Due"} ${said(r.date)}.` : `Done ${said(r.date)}.`, usingNow(contact)],
      actions: waits ? [doneButton("activities", r, { status: "done", date: app.today }), moveButton("activities", r), emailButton(contact)] : planButton({ contact_id: r.contact_id, deal_id: r.deal_id }),
      main: doNotContact(contact),
      after: [deal && section("Deal", h("p", { class: "sum" }, recordLink("deals", deal), h("span", {}, dealLine(deal))), stages("deals", deal)), history({ contact, deal })],
      aside: contact ? person(contact) : details("activities", r),
    };
  },
  deals(r) {
    const contact = find("contacts", r.contact_id);
    const company = find("companies", r.company_id);
    const pct = r.probability ?? stageProbability[r.stage];
    const { weighted } = pipeline([r], app.today);
    return {
      why: [sentence(dealLine(r)) || "No amount yet.", r.stage === "lost" && r.lost_reason && ` ${sentence(r.lost_reason)}`, usingNow(contact)],
      controls: stages("deals", r),
      actions: closeButtons("deals", r),
      main: [doNotContact(contact), nextSteps({ deal: r, contact })],
      after: [history({ contact, deal: r }), isOpen(r) && r.value && section("Forecast", h("p", { class: "text" }, `${pct}% likely${r.probability === null ? `, the default for ${r.stage}` : ""}. Counts as ${sums(weighted)}.`))],
      aside: contact ? person(contact) : company && h("aside", {}, h("h2", {}, recordLink("companies", company)), companyFacts(company)),
    };
  },
  contacts(r) {
    const deals = app.data.deals.filter((d) => d.contact_id === r.id);
    const last = lastContact(r.id);
    return {
      why: [sentence([r.role, nameOf("companies", r.company_id)].filter(Boolean).join(" at ")), ` ${last ? `Last contact ${last}.` : "Not contacted yet."}`, usingNow(r)],
      actions: [emailButton(r, "main"), r.phone && r.outreach === "ok" && linkButton("Call", `tel:${r.phone.replace(/[^\d+]/g, "")}`, "call"), planButton({ contact_id: r.id })],
      main: [doNotContact(r), nextSteps({ contact: r }), deals.length > 0 && section("Deals", list("deals", deals))],
      after: history({ contact: r }),
      aside: person(r, "Details"),
    };
  },
  companies(r) {
    const of = (name) => app.data[name].filter((x) => x.company_id === r.id);
    const values = { company_id: r.id, business_id: r.business_id };
    return {
      why: sentence(join(r.status, r.industry, r.size && `${r.size} people`)),
      actions: [button("New contact", () => openNew("contacts", { company_id: r.id }, location.hash)), button("New deal", () => openNew("deals", values, location.hash))],
      main: [of("contacts").length > 0 && section("People", list("contacts", of("contacts"))), of("deals").length > 0 && section("Deals", list("deals", of("deals")))],
      after: history({ company: r }),
      aside: h("aside", {}, h("h2", {}, "Details"), companyFacts(r)),
    };
  },
  leads: (r) => ({
    why: [sentence(join(r.company, amount(r))), r.next_step && ` Next: ${r.next_step}${r.next_date ? `, ${said(r.next_date)}` : ""}.`],
    controls: stages("leads", r),
    actions: [closeButtons("leads", r), isOpen(r) && r.next_date && moveButton("leads", r)],
  }),
  tasks: (r) => todo("tasks", r, "todo", "doing"),
  milestones: (r) => todo("milestones", r, "planned", "in progress"),
  goals(r) {
    const { current, pct } = progress(r);
    return { why: `${money(current)} of ${money(r.target)}${r.due_date ? `, due ${said(r.due_date)}` : ""}.`, main: h("progress", { max: 100, value: pct, "aria-label": `${pct}% reached` }) };
  },
  ideas: (r) => ({ why: sentence(join(r.score !== null && `score ${r.score} of 100`, r.next_step && `next: ${r.next_step}`)), controls: choice("Status", optionsOf("ideas", "status").map((s) => [s, word(s)]), r.status, (status) => update("ideas", r.id, { status }, `Moved to ${status}.`)) }),
  decisions: (r) => ({
    why: `Decided ${said(r.date)}.${r.outcome || !r.review_date ? "" : ` Review due ${said(r.review_date)}.`}`,
    actions: !r.outcome && [linkButton("Write what happened", `${linkTo("decisions", r.id)}/edit`, "review", "main"), r.review_date && moveButton("decisions", r)],
  }),
  reviews: (r) => ({ why: r.rating && `Rated ${r.rating} of 5.`, aside: false }),
  transactions: (r) => ({ why: `${word(r.kind)} on ${day(r.date, app.today)}.`, main: h("p", { class: "sum" }, h("strong", {}, money(r.kind === "revenue" ? r.amount : -r.amount))) }),
  subscriptions: (r) => ({ why: `${money(r.monthly)} a month ${began(r)}${r.end_date ? `, until ${day(r.end_date, app.today)}` : ""}.` }),
  businesses: (r) => ({
    why: `${r.stage}. ${money(mrr(app.data.subscriptions, app.today, r.id))} a month from subscriptions, ${money(totals(app.data.transactions, `${app.today.slice(0, 4)}-01-01`, app.today, r.id).net)} net this year.`,
    actions: button("Show only this business", () => { app.filter = r.id; app.go("#today"); }),
  }),
};
/** Tasks and milestones: start, finish, put off, or take up again. */
function todo(name, r, first, going) {
  return {
    why: sentence(join(isWaiting(name, r) ? r.status !== first && word(r.status) : word(r.status), r.priority, r.due_date && isWaiting(name, r) && `due ${said(r.due_date)}`)) || "No date yet.",
    actions: isWaiting(name, r) ? [doneButton(name, r, { status: "done" }), r.status === first && button("Start", () => update(name, r.id, { status: going }, "Started.")), moveButton(name, r)]
      : button("Take up again", () => update(name, r.id, { status: first }, "Taken up again.")),
  };
}

const list = (name, rows) => h("ul", {}, rows.map((r) => h("li", {}, line(name, r))));
const texts = (name, r) => entities[name].fields.filter((f) => f.type === "textarea" && r[f.name]).map((f) => section(f.label, h("p", { class: "text" }, r[f.name])));
const website = (text) => (/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(text ?? "") ? h("a", { href: /^https?:/i.test(text) ? text : `https://${text}`, target: "_blank", rel: "noreferrer" }, text) : text);
const companyFacts = (r) => facts([["Status", word(r.status)], ["Website", website(r.website)], ["Industry", r.industry], ["People", r.size], ["Country", r.country], ["Business", nameOf("businesses", r.business_id)]]);
/** Every short field of a record that has a value. */
function details(name, r) {
  const show = (f) => (f.type === "business" ? nameOf("businesses", r[f.name]) : f.type === "ref" ? nameOf(f.to, r[f.name]) : r[f.name] === null ? "" : f.type === "money" ? money(r[f.name]) : f.type === "date" ? dated(r[f.name]) : f.type === "select" ? word(r[f.name]) : String(r[f.name]));
  return h("aside", {}, h("h2", {}, "Details"), facts(entities[name].fields.filter((f) => f.type !== "textarea" && !["title", "name", "customer", "summary", "week_of"].includes(f.name)).map((f) => [f.label.replace(/ \(.*/, ""), show(f)])));
}

/** A person beside a deal or an activity: who they are, where they are in your apps, and what you can do there. */
function person(contact, heading) {
  const apps = presence(contact.email);
  return h("aside", {}, h("h2", {}, heading ?? recordLink("contacts", contact)),
    facts([["Role", join(contact.role, nameOf("companies", contact.company_id))], ["Email", contact.email], ["Phone", contact.phone], ["Source", heading && contact.source && word(contact.source)],
      ...apps.flatMap(({ item, p, on }) => [["In your app", on ? h("span", { class: "ok" }, dot(), `On ${item.name} now`) : join(item.name, p.last_seen_at && ago(p.last_seen_at))], ["Plan", p.plan && join(p.plan, p.created_at && `joined ${day(p.created_at.slice(0, 10), app.today)}`)]])]),
    apps.flatMap(({ item, p }) => personActions(item, p)));
}
/** What your records say about someone who uses an app. */
export function contactFacts(contact) {
  const deals = app.data.deals.filter((d) => d.contact_id === contact.id && isOpen(d));
  const [next] = planned((a) => a.contact_id === contact.id);
  return h("aside", {}, h("h2", {}, "In your contacts"), facts([["Company", nameOf("companies", contact.company_id)], ["Role", contact.role],
    [deals.length > 1 ? "Open deals" : "Open deal", deals.length > 0 && deals.map((d) => h("div", {}, recordLink("deals", d), amount(d) && `, ${amount(d)}`))],
    ["Next step", next && h("a", { href: linkTo("activities", next.id), class: next.date < app.today && "late" }, `${next.summary}, ${said(next.date)}`)]]));
}

function nextSteps({ contact, deal }) {
  const steps = planned((a) => (deal ? a.deal_id === deal.id : a.contact_id === contact.id));
  if (!steps.length && !(deal && isOpen(deal))) return null; // a person's page has the button at the top
  return section(steps.length > 1 ? "Next steps" : "Next step", steps.map((a) => h("p", { class: "sum" }, recordLink("activities", a), h("span", { class: a.date < app.today && "late" }, `${a.date > app.today ? "" : "Due "}${said(a.date)}`))),
    !steps.length && planButton({ contact_id: contact?.id ?? "", deal_id: deal.id }));
}

const noteKinds = ["call", "email", "meeting", "note"];
/** What happened, newest first. With a person or a deal there is a box to add to it. */
export function history({ contact, deal, company }) {
  const of = (name) => new Set(app.data[name].filter((r) => r.company_id === company?.id).map((r) => r.id));
  const contacts = company ? of("contacts") : new Set([contact?.id]);
  const deals = company ? of("deals") : new Set([deal?.id]);
  const events = [
    ...app.data.activities.filter((a) => a.status === "done" && (contacts.has(a.contact_id) || deals.has(a.deal_id))).map((a) => ({ date: a.date, mark: activityIcon[a.kind], text: recordLink("activities", a), more: a.detail })),
    ...app.data.deals.filter((d) => !isOpen(d) && d.close_date && d.id !== deal?.id && (contacts.has(d.contact_id) || deals.has(d.id))).map((d) => ({ date: d.close_date, mark: "deal", text: [recordLink("deals", d), ` ${d.stage}`], more: amount(d) })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  if (company && !events.length) return null;
  const key = `note ${contact?.id} ${deal?.id}`;
  const save = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api("POST", "/api/activities", { date: app.today, status: "done", kind: form.get("kind"), ...splitNote(form.get("text")), contact_id: contact?.id ?? "", deal_id: deal?.id ?? "" });
      dropDraft(key);
      await app.refresh();
    } catch (e) {
      say(e.message, { bad: true });
    }
  };
  return section("History", (contact || deal) && keepDraft(h("form", { class: "write", onsubmit: save },
    h("textarea", { name: "text", rows: 2, required: true, "aria-label": "What happened", placeholder: "Write what happened" }),
    h("div", {}, noteKinds.map((kind, i) => h("label", {}, h("input", { type: "radio", name: "kind", value: kind, checked: i === 0 }), word(kind))), h("button", { class: "b main" }, "Save"))), key),
  h("ul", { class: "log" }, events.map((e) => h("li", {}, h("span", {}, dayOrWord(e.date)), icon(e.mark), h("div", {}, e.text, e.more && h("p", {}, e.more))))));
}
const dayOrWord = (date) => (Math.abs(daysBetween(date, app.today)) < 2 ? dated(date) : day(date, app.today));

export function recordPage(name, key, mode) {
  if (key === "new") return form(name);
  const r = find(name, Number(key));
  if (!r) return [pageBar([entities[name].title]), h("div", { class: "body" }, h("div", {}, h("h1", {}, "This record no longer exists"), h("p", { class: "why" }, "It was deleted, or the link is old.")))];
  if (mode === "edit") return form(name, r);
  const { type = word(entities[name].one), why, controls, actions, main, after, aside } = pages[name](r);
  const tools = [actions].flat(Infinity).filter(Boolean);
  const edit = `${linkTo(name, r.id)}/edit`;
  return [
    pageBar([businessName(name, r), nameOf("companies", r.company_id ?? find("contacts", r.contact_id)?.company_id), type]),
    h("div", { class: "body" }, h("div", {}, h("h1", { tabindex: -1 }, titleOf(name, r)), why && h("p", { class: "why" }, why), controls,
      h("div", { class: "acts" }, tools, tools.length ? h("a", { class: "b icon", href: edit, "aria-label": "Edit", title: "Edit" }, icon("edit")) : linkButton("Edit", edit, "edit")), main, texts(name, r), after),
    aside ?? details(name, r)),
  ];
}

// ---- The form

function field(f, value) {
  const common = { id: `f-${f.name}`, name: f.name, required: f.required };
  const others = f.type === "ref" ? f.to : f.type === "business" && "businesses";
  const options = others ? [["", "None"], ...app.data[others].map((r) => [r.id, nameOf(others, r.id)])]
    : f.type === "select" && [...(f.required ? [] : [["", "Not set"]]), ...f.options.map((o) => [o, word(o)])];
  if (options) return h("select", common, options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)));
  if (f.type === "textarea") return h("textarea", { ...common, rows: 3 }, value ?? "");
  return h("input", { ...common, value: f.type === "money" && value !== undefined && value !== null ? (value / 100).toFixed(2) : value ?? "", type: { date: "date", int: "number", email: "email" }[f.type] ?? "text",
    inputmode: f.type === "money" && "decimal", min: f.type === "int" && 0, max: f.max, autocomplete: "off" });
}

/** The form for a new record or an existing one. What is typed is kept until it is saved or cancelled. */
function form(name, r) {
  const def = entities[name];
  const { values, back } = !r && fresh.hash === location.hash ? fresh : {};
  const key = `${location.hash} ${JSON.stringify(values)}`;
  const starts = r ?? { business_id: app.filter || null, ...Object.fromEntries(def.fields.filter((f) => f.type === "date" && f.required).map((f) => [f.name, app.today])), ...values };
  const error = h("p", { class: "late", role: "alert" });
  const save = h("button", { class: "b main" }, "Save");
  const leave = (hash) => { dropDraft(key); app.go(hash); };
  const submit = async (event) => {
    event.preventDefault();
    const raw = new FormData(event.target);
    const body = {};
    for (const f of def.fields) {
      const text = String(raw.get(f.name) ?? "").trim();
      body[f.name] = text === "" ? "" : f.type === "money" ? parseMoney(text) : ["int", "ref", "business"].includes(f.type) ? Number(text) : text;
      if (body[f.name] === null) {
        error.textContent = `${f.label}: use a number like 1,250.50`;
        return event.target.elements[f.name].focus();
      }
    }
    save.disabled = true;
    try {
      const { id } = await api(r ? "PUT" : "POST", `/api/${name}${r ? `/${r.id}` : ""}`, body);
      await app.load();
      leave(back ?? linkTo(name, id));
    } catch (e) {
      error.textContent = e.message;
      save.disabled = false;
    }
  };
  const destroy = async () => {
    if (!confirm(`Delete this ${def.one}? This cannot be undone.`)) return;
    try {
      await api("DELETE", `/api/${name}/${r.id}`);
      await app.load();
      leave(`#${app.page}`);
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return [pageBar([def.title, r ? titleOf(name, r) : `New ${def.one}`]), h("div", { class: "body" }, h("div", {}, h("h1", {}, r ? `Edit ${titleOf(name, r)}` : `New ${def.one}`),
    keepDraft(h("form", { class: "fields", onsubmit: submit },
      def.fields.map((f) => h("label", { for: `f-${f.name}`, class: (f.type === "textarea" || f.type === "text" || f.label.length > 30) && "wide" }, f.label + (f.required ? " *" : ""), field(f, starts[f.name]))),
      error, h("div", { class: "acts" }, save, button("Cancel", () => leave(back ?? (r ? linkTo(name, r.id) : `#${app.page}`))), r && button("Delete", destroy, { look: "late" }))), key)))];
}

// ---- The board

/** Drag a card to another stage. A copy follows the pointer, then settles on the real card. */
function enableDrag(board) {
  board.addEventListener("pointerdown", (e) => {
    const card = e.target.closest?.(".card");
    if (!card || e.button !== 0) return;
    if (e.pointerType === "touch" && !e.target.closest(".grip")) return; // a finger scrolls unless it takes the handle
    const id = Number(card.dataset.deal);
    const origin = card.getBoundingClientRect();
    let ghost = null;
    let dock = null;
    let over = null;
    const setOver = (target) => {
      over?.classList.remove("over");
      target?.classList.add("over");
      over = target;
    };
    const move = (m) => {
      const dx = m.clientX - e.clientX;
      const dy = m.clientY - e.clientY;
      if (!ghost) {
        if (Math.hypot(dx, dy) < 6) return;
        ghost = card.cloneNode(true);
        ghost.classList.add("ghost");
        ghost.removeAttribute("data-deal");
        Object.assign(ghost.style, { left: `${origin.left}px`, top: `${origin.top}px`, width: `${origin.width}px` });
        dock = h("div", { class: "dock", "aria-hidden": "true" }, ["won", "lost"].map((s) => h("div", { "data-stage": s }, word(s))));
        document.body.append(ghost, dock);
        card.classList.add("lifted");
      }
      ghost.style.transform = `translate(${dx}px, ${dy}px)`;
      setOver(document.elementsFromPoint(m.clientX, m.clientY).find((n) => n.dataset?.stage) ?? null);
    };
    const end = async (u) => {
      for (const [type, listener] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]]) removeEventListener(type, listener);
      if (!ghost) return;
      const swallow = (c) => { c.preventDefault(); c.stopPropagation(); }; // the click that ends a drag must not open the deal
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, { capture: true }));
      const stage = u.type === "pointerup" ? over?.dataset.stage : undefined;
      setOver(null);
      dock.remove();
      if (stage && stage !== find("deals", id).stage) await setStage("deals", id, stage);
      card.classList.remove("lifted");
      const to = document.querySelector(`.card[data-deal="${id}"]`)?.getBoundingClientRect();
      if (to && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        await ghost.animate({ transform: `translate(${to.left - origin.left}px, ${to.top - origin.top}px)` }, { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }).finished;
      }
      ghost.remove();
    };
    for (const [type, listener] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]]) addEventListener(type, listener);
  });
}

export function board() {
  const deals = app.data.deals.filter((d) => inBusiness("deals", d));
  const p = openDeals();
  const card = (d) => {
    const { sub, subLate } = nextLine(d);
    return h("div", { class: "card", "data-deal": d.id }, h("a", { href: `#deals/${d.id}`, draggable: "false" }, d.title), h("span", { class: "grip", "aria-hidden": "true" }, icon("grip")),
      h("p", {}, nameOf("companies", d.company_id) ?? "No company"), h("p", {}, amount(d) || "No amount yet"), h("p", { class: subLate && "late" }, sub));
  };
  const columns = h("div", { class: "board" }, optionsOf("deals", "stage").filter((stage) => isOpen({ stage })).map((stage) => {
    const here = deals.filter((d) => d.stage === stage);
    return h("section", { "data-stage": stage, "aria-label": word(stage) }, h("h2", {}, word(stage), h("span", {}, String(here.length))), h("p", {}, sums(pipeline(here, app.today).total)), here.map(card));
  }));
  enableDrag(columns);
  return h("div", { class: "body full" }, facts([
    ["Open", sums(p.total) || money(0)], ["Weighted by chance", sums(p.weighted) || money(0)],
    [`Won in ${app.today.slice(0, 4)}`, `${sums(p.wonThisYear) || money(0)}, ${plural(p.wonThisYear.count, "deal")}`],
    ["Win rate", p.winRate === null ? "No closed deals yet" : `${p.winRate}% of ${plural(p.closed, "closed deal")}`]]),
    !p.openCount && h("div", { class: "acts" }, button("New deal", () => openNew("deals"), { look: "main", icon: "plus" })), columns);
}

// ---- Profit and loss

const lastYear = () => totals(app.data.transactions, `${months(app.today)[0]}-01`, `${app.today.slice(0, 7)}-31`, app.filter);

/** Revenue and expenses side by side for each month. The table below has the same figures. */
function chart(series) {
  const most = Math.max(...series.flatMap((m) => [m.revenue, m.expenses]));
  const unit = 10 ** Math.floor(Math.log10(most));
  const top = [1, 2, 3, 4, 5, 6, 8, 10].find((n) => n * unit >= most) * unit;
  const bar = (value, name) => {
    const el = h("i", { class: name });
    el.style.height = `${(value / top) * 100}%`;
    return el;
  };
  return h("figure", { class: "chart" }, h("figcaption", {}, h("span", {}, h("i", { class: "revenue" }), "Revenue"), h("span", {}, h("i", { class: "expense" }), "Expenses")),
    h("div", { class: "plot", role: "img", "aria-label": "Revenue and expenses for each of the last 12 months. The figures are in the table below." },
      h("span", { class: "scale" }, money(top)), h("span", { class: "scale" }, money(top / 2)),
      series.map((m) => h("div", {}, h("div", {}, bar(m.revenue, "revenue"), bar(m.expenses, "expense")), h("span", {}, monthNames[Number(m.month.slice(5)) - 1].slice(0, 3)),
        h("p", {}, h("b", {}, monthName(m.month)), h("span", {}, `Revenue ${money(m.revenue)}`), h("span", {}, `Expenses ${money(m.expenses)}`))))));
}
export function moneyPage() {
  const series = monthly(app.data.transactions, app.today, app.filter);
  const net = (v) => h("span", { class: v < 0 && "late" }, money(v));
  const cells = (name, t) => [name, money(t.revenue), money(t.expenses), net(t.net)];
  const year = totals(app.data.transactions, `${app.today.slice(0, 4)}-01-01`, app.today, app.filter);
  const recurring = mrr(app.data.subscriptions, app.today, app.filter);
  return [
    pageBar([app.filter && nameOf("businesses", app.filter), "Profit and loss"], button("New transaction", () => openNew("transactions"), { icon: "plus" })),
    h("div", { class: "body" }, h("div", { class: "wide" }, h("h1", {}, "Profit and loss"),
      h("p", { class: "why" }, "Money received and spent, from your transactions. Not an accounting or tax statement."),
      h("div", { class: "across" }, facts([[`Net in ${monthName(app.today.slice(0, 7))}`, net(series.at(-1).net)], [`Net in ${app.today.slice(0, 4)}`, net(year.net)], ["Subscriptions a month", money(recurring)], ["Subscriptions a year", money(recurring * 12)]])),
      series.some((m) => m.revenue || m.expenses) && chart(series),
      table(["Month", "Revenue", "Expenses", "Net"], [...series.toReversed().map((m) => cells(monthName(m.month), m)), cells(h("b", {}, "12 months"), lastYear())]))),
  ];
}
