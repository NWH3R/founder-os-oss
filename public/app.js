import { entities } from "/schema.js";
import { parseCsv } from "/csv.js";
import { daysBetween, followUps, goalCurrent, goingQuiet, isOpen, lastTouch, monthly, mrr, parseMoney, pipeline, totals } from "/metrics.js";

const $ = (id) => document.getElementById(id);
let data;
let filter = 0; // business id, 0 = all
let search = "";
let importNote = ""; // shown once on the contacts page after a CSV import

/** DOM builder. Text is always inserted as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const svg = ["svg", "rect", "line", "text", "title", "g"].includes(tag);
  const el = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === false || v === undefined || v === null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const now = new Date();
const today = new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const eur = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
const money = (cents) => eur.format((cents ?? 0) / 100);
const businessName = (id) => data.businesses.find((b) => b.id === id)?.name ?? "";
const labelOf = (table, id) => data[table].find((r) => r.id === id)?.[entities[table].display] ?? "";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const contactName = (id) => labelOf("contacts", id);
const dealMoney = (v) => [v.monthly && `${money(v.monthly)}/month`, v.oneOff && `${money(v.oneOff)} one-off`].filter(Boolean).join(" + ") || money(0);
const payload = (record) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== "id" && k !== "created_at"));

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  return json;
}
async function load() {
  const state = await api("GET", "/api/state");
  data = state.data;
  $("banner").hidden = !state.demo;
}

const businessFilter = () =>
  h("select", { "aria-label": "Filter by business", onchange: (e) => { filter = Number(e.target.value); render(); } },
    h("option", { value: 0 }, "All businesses"),
    data.businesses.map((b) => h("option", { value: b.id, selected: b.id === filter }, b.name)));

const header = (title, ...actions) => h("div", { class: "head" }, h("h1", {}, title), h("div", { class: "actions" }, actions));
const stat = (label, value, hint, tone) =>
  h("div", { class: "stat" }, h("div", { class: "label" }, label), h("div", { class: `value ${tone ?? ""}` }, value), h("div", { class: "hint" }, hint ?? ""));
const panel = (title, ...body) => h("section", { class: "panel" }, h("h2", {}, title), body);
const empty = (text) => h("p", { class: "empty" }, text);
const table = (heads, rows) =>
  h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", { class: x.num && "num" }, x.label ?? x)))), h("tbody", {}, rows)));

function chart(series) {
  const max = Math.max(1, ...series.flatMap((m) => [m.revenue, m.expenses]));
  if (series.every((m) => !m.revenue && !m.expenses)) return empty("No transactions in the last 12 months. Add revenue or expenses to see the trend.");
  const W = 600, H = 180, step = W / series.length, scale = (v) => (v / max) * (H - 30);
  return h("div", {},
    h("div", { class: "legend" }, h("span", { class: "key rev" }), "Revenue", h("span", { class: "key exp" }), "Expenses", h("span", { class: "hint" }, `Peak ${money(max)}`)),
    h("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Revenue and expenses, last 12 months. The figures are on the Profit and loss page." },
      h("line", { x1: 0, x2: W, y1: H - 20, y2: H - 20, class: "axis" }),
      series.map((m, i) => h("g", {},
        h("title", {}, `${m.month}: revenue ${money(m.revenue)}, expenses ${money(m.expenses)}`),
        h("rect", { class: "rev", x: i * step + step * 0.18, width: step * 0.3, y: H - 20 - scale(m.revenue), height: scale(m.revenue), rx: 2 }),
        h("rect", { class: "exp", x: i * step + step * 0.52, width: step * 0.3, y: H - 20 - scale(m.expenses), height: scale(m.expenses), rx: 2 }),
        h("text", { x: i * step + step / 2, y: H - 6, "text-anchor": "middle" }, m.month.slice(5))))));
}

function progress(goal) {
  const current = goalCurrent(goal, data, today);
  const pct = goal.target ? Math.max(0, Math.min(100, Math.round((current / goal.target) * 100))) : 0;
  return h("div", { class: "goal" },
    h("div", {}, h("strong", {}, goal.title), h("span", { class: "hint" }, `${money(current)} of ${money(goal.target)} (${pct}%)`)),
    h("progress", { max: 100, value: pct, "aria-label": goal.title }));
}

const link = (hash, text) => h("a", { href: `#${hash}` }, text);
const items = (rows, emptyText, line) =>
  rows.length ? h("ul", { class: "list" }, rows.slice(0, 6).map((r) => h("li", {}, line(r)))) : empty(emptyText);
const due = (date) => (date ? h("span", { class: date < today ? "hint bad" : "hint" }, date) : null);
const inFilter = (rows) => (filter ? rows.filter((r) => r.business_id === filter) : rows);

function dashboard() {
  const id = filter || undefined;
  const month = totals(data.transactions, `${today.slice(0, 7)}-01`, today, id);
  const year = totals(data.transactions, `${today.slice(0, 4)}-01-01`, today, id);
  const current = mrr(data.subscriptions, today, id);
  const open = inFilter(data.leads).filter((l) => !["won", "lost"].includes(l.stage));
  return [
    header("Dashboard", businessFilter()),
    h("div", { class: "stats" },
      stat("MRR", money(current), `ARR ${money(current * 12)}`),
      stat("Revenue this month", money(month.revenue), `Year ${money(year.revenue)}`),
      stat("Expenses this month", money(month.expenses), `Year ${money(year.expenses)}`),
      stat("Net this month", money(month.net), `Year ${money(year.net)}`, month.net < 0 ? "bad" : month.net > 0 ? "good" : "")),
    panel("Last 12 months", chart(monthly(data.transactions, today, id))),
    h("div", { class: "grid" },
      panel("Priorities", items(inFilter(data.tasks).filter((t) => t.status !== "done"), "No open tasks.",
        (t) => [h("span", { class: "tag" }, t.priority), link("tasks", t.title), due(t.due_date)])),
      panel("Milestones", items(inFilter(data.milestones).filter((m) => ["planned", "in progress"].includes(m.status)), "No open milestones.",
        (m) => [link("milestones", m.title), h("span", { class: "hint" }, businessName(m.business_id)), due(m.due_date)])),
      panel("Goals", inFilter(data.goals).length ? inFilter(data.goals).map(progress) : empty("No goals yet. Add one under Financial goals.")),
      panel(`Pipeline (${open.length} open, ${money(open.reduce((s, l) => s + (l.value ?? 0), 0))}/month)`,
        items(open, "No open leads.", (l) => [link("leads", l.name), h("span", { class: "hint" }, l.next_step ?? l.stage), due(l.next_date)])),
      panel(`Follow-ups due (${followUps(data.activities, today).length})`, items(followUps(data.activities, today), "No follow-ups due.",
        (a) => [link("crm", a.summary), h("span", { class: "hint" }, contactName(a.contact_id)), due(a.date)])),
      panel("Decisions to review", items(inFilter(data.decisions).filter((d) => d.review_date && d.review_date <= today && !d.outcome), "Nothing due.",
        (d) => [link("decisions", d.title), due(d.review_date)])),
      panel("Weekly review", data.reviews[0]
        ? [h("p", { class: "hint" }, `Week of ${data.reviews[0].week_of}`), h("p", { class: "pre" }, data.reviews[0].priorities ?? "No priorities recorded."), link("reviews", "Open reviews")]
        : [empty("No reviews yet."), link("reviews", "Write the first one")])),
  ];
}

function profitAndLoss() {
  const id = filter || undefined;
  const series = monthly(data.transactions, today, id).reverse();
  const sum = series.reduce((a, m) => ({ revenue: a.revenue + m.revenue, expenses: a.expenses + m.expenses, net: a.net + m.net }), { revenue: 0, expenses: 0, net: 0 });
  const num = (v, bad) => h("td", { class: `num ${bad && v < 0 ? "bad" : ""}` }, money(v));
  return [
    header("Profit and loss", businessFilter()),
    h("p", { class: "note" }, "Last 12 months, cash basis, from recorded transactions. Not an accounting or tax statement."),
    table(["Month", { label: "Revenue", num: true }, { label: "Expenses", num: true }, { label: "Net", num: true }], [
      ...series.map((m) => h("tr", {}, h("td", {}, m.month), num(m.revenue), num(m.expenses), num(m.net, true))),
      h("tr", { class: "total" }, h("td", {}, "Total"), num(sum.revenue), num(sum.expenses), num(sum.net, true)),
    ]),
  ];
}

function cellValue(field, value) {
  if (field.type === "business") return businessName(value);
  if (field.type === "ref") return labelOf(field.to, value);
  if (value === null) return "";
  if (field.type === "money") return money(value);
  return String(value);
}

function edit(name, record, preset) {
  const def = entities[name];
  const error = h("p", { class: "bad", role: "alert" });
  const control = (field) => {
    const value = (record ?? preset)?.[field.name];
    const common = { name: field.name, id: `f-${field.name}`, required: field.required };
    if (field.type === "textarea") return h("textarea", { ...common, rows: 3 }, value ?? "");
    if (field.type === "select") return h("select", common, field.options.map((o) => h("option", { value: o, selected: o === value }, o)));
    if (field.type === "ref") {
      return h("select", common, h("option", { value: "" }, "None"),
        data[field.to].map((r) => h("option", { value: r.id, selected: r.id === value }, r[entities[field.to].display])));
    }
    if (field.type === "business") {
      const chosen = record ? value : filter;
      return h("select", common, h("option", { value: "" }, "None"), data.businesses.map((b) => h("option", { value: b.id, selected: b.id === chosen }, b.name)));
    }
    const shown = value === null || value === undefined ? (field.type === "date" && field.required && !record ? today : "") : field.type === "money" ? (value / 100).toFixed(2) : value;
    return h("input", { ...common, value: shown, type: field.type === "date" ? "date" : field.type === "int" ? "number" : field.type === "email" ? "email" : "text", inputmode: field.type === "money" ? "decimal" : undefined, min: field.type === "int" ? 0 : undefined, max: field.max });
  };
  const submit = async (event) => {
    event.preventDefault();
    const raw = new FormData(event.target);
    const body = {};
    for (const field of def.fields) {
      let v = String(raw.get(field.name) ?? "").trim();
      if (v !== "" && field.type === "money") {
        v = parseMoney(v);
        if (v === null) return void (error.textContent = `${field.label}: use a number like 1,250.50`);
      } else if (v !== "" && (field.type === "int" || field.type === "business" || field.type === "ref")) v = Number(v);
      body[field.name] = v;
    }
    try {
      await api(record ? "PUT" : "POST", `/api/${name}${record ? `/${record.id}` : ""}`, body);
      $("dialog").close();
      await refresh();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  const destroy = async () => {
    if (!confirm(`Delete this ${def.one}? This cannot be undone.`)) return;
    try {
      await api("DELETE", `/api/${name}/${record.id}`);
      $("dialog").close();
      await refresh();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  $("dialog").replaceChildren(h("form", { onsubmit: submit },
    h("h2", {}, `${record ? "Edit" : "New"} ${def.one}`),
    def.fields.map((field) => h("label", { for: `f-${field.name}` }, field.label + (field.required ? " *" : ""), control(field))),
    related(name, record),
    error,
    h("div", { class: "actions" },
      record && h("button", { type: "button", class: "quiet bad", onclick: destroy }, "Delete"),
      h("span", { class: "spacer" }),
      h("button", { type: "button", class: "quiet", onclick: () => $("dialog").close() }, "Cancel"),
      h("button", {}, "Save"))));
  $("dialog").showModal();
}

const openRecord = (table, r, text) => h("button", { class: "row", type: "button", onclick: () => edit(table, r) }, text);
const quickLog = (preset) => h("button", { type: "button", class: "quiet", onclick: () => edit("activities", null, preset) }, "Log activity");

/** Records connected to the one being edited, shown inside its dialog. */
function related(name, record) {
  if (!record || !["companies", "contacts", "deals"].includes(name)) return null;
  const section = (title, rows, line) => rows.length ? h("section", { class: "related" }, h("h3", {}, title), h("ul", { class: "list" }, rows.slice(0, 8).map((r) => h("li", {}, line(r))))) : null;
  const activity = (a) => [h("span", { class: "tag" }, a.kind), openRecord("activities", a, a.summary), h("span", { class: a.status === "planned" && a.date <= today ? "hint bad" : "hint" }, `${a.status === "planned" ? "planned " : ""}${a.date}`)];
  const deal = (d) => [openRecord("deals", d, d.title), h("span", { class: "tag" }, d.stage), h("span", { class: "hint" }, d.value ? money(d.value) : "")];
  if (name === "companies") {
    return [
      section("Contacts", data.contacts.filter((c) => c.company_id === record.id), (c) => [openRecord("contacts", c, c.name), h("span", { class: "hint" }, c.role ?? "")]),
      section("Deals", data.deals.filter((d) => d.company_id === record.id), deal),
    ];
  }
  const own = name === "contacts" ? (a) => a.contact_id === record.id : (a) => a.deal_id === record.id;
  return [
    name === "contacts" && section("Deals", data.deals.filter((d) => d.contact_id === record.id), deal),
    section("Activity", data.activities.filter(own), activity),
    h("div", { class: "actions" }, quickLog(name === "contacts" ? { contact_id: record.id } : { deal_id: record.id, contact_id: record.contact_id })),
    name === "contacts" && record.outreach === "do not contact" && h("p", { class: "bad" }, "This person asked not to be contacted."),
  ];
}

const stages = ["lead", "qualified", "proposal", "negotiation"];
async function update(name, record, changes) {
  try {
    await api("PUT", `/api/${name}/${record.id}`, { ...payload(record), ...changes });
    await refresh();
  } catch (e) {
    alert(e.message);
  }
}

function crm() {
  const id = filter || undefined;
  const p = pipeline(data.deals, today, id);
  const deals = inFilter(data.deals);
  const card = (d) => h("div", { class: "card" },
    openRecord("deals", d, d.title),
    h("div", { class: "hint" }, [labelOf("companies", d.company_id), d.value ? `${money(d.value)} ${d.billing === "monthly" ? "/month" : "one-off"}` : ""].filter(Boolean).join(" · ")),
    h("div", { class: "hint" }, `${d.probability ?? ""}${d.probability === null ? "" : "% · "}${d.close_date ? `close ${d.close_date}` : "no close date"}`),
    h("select", { "aria-label": `Stage of ${d.title}`, onchange: (e) => update("deals", d, { stage: e.target.value }) },
      ["lead", "qualified", "proposal", "negotiation", "won", "lost"].map((x) => h("option", { value: x, selected: x === d.stage }, x))));
  const quiet = goingQuiet(inFilter(data.deals), data.activities, today);
  const due = followUps(data.activities, today);
  return [
    header("CRM", businessFilter(),
      h("button", { type: "button", class: "quiet", onclick: () => edit("contacts") }, "New contact"),
      h("button", { type: "button", class: "quiet", onclick: () => edit("activities") }, "Log activity"),
      h("button", { type: "button", onclick: () => edit("deals", null, { business_id: filter || null }) }, "New deal")),
    h("div", { class: "stats" },
      stat("Open deals", String(p.openCount), `Pipeline ${dealMoney(p.total)}`),
      stat("Weighted forecast", dealMoney(p.weighted), "Probability × value"),
      stat("Won this year", dealMoney(p.wonThisYear), `${plural(p.wonThisYear.count, "deal")}, by close date`),
      stat("Win rate", p.winRate === null ? "n/a" : `${p.winRate}%`, p.closed ? `${plural(p.closed, "closed deal")}, all time` : "No closed deals yet")),
    panel(`Follow-ups due (${due.length})`, due.length ? h("ul", { class: "list" }, due.map((a) => h("li", {},
      h("span", { class: "tag" }, a.kind), openRecord("activities", a, a.summary), h("span", { class: "hint" }, contactName(a.contact_id)),
      h("span", { class: "hint bad" }, a.date), h("button", { type: "button", class: "quiet", onclick: () => update("activities", a, { status: "done" }) }, "Done")))) : empty("Nothing due. Add a planned activity to a deal or contact.")),
    h("section", { class: "board", "aria-label": "Deals by stage" }, stages.map((stage) => {
      const column = deals.filter((d) => d.stage === stage);
      return h("div", { class: "column" }, h("h2", {}, `${stage} (${column.length})`), column.length ? column.map(card) : h("p", { class: "empty" }, "None"));
    })),
    panel("Going quiet", quiet.length ? h("ul", { class: "list" }, quiet.slice(0, 8).map(({ deal, quiet: days }) => h("li", {},
      openRecord("deals", deal, deal.title), h("span", { class: "hint" }, days === null ? "never contacted" : `${plural(days, "day")} since last contact`)))) : empty("Every open deal had contact in the last 14 days.")),
    panel("Closed", deals.filter((d) => !isOpen(d)).length ? h("ul", { class: "list" }, deals.filter((d) => !isOpen(d)).slice(0, 8).map((d) => h("li", {},
      h("span", { class: "tag" }, d.stage), openRecord("deals", d, d.title), h("span", { class: "hint" }, d.stage === "lost" ? (d.lost_reason ?? "") : d.close_date ?? "")))) : empty("No closed deals yet.")),
  ];
}

const extraColumns = {
  businesses: [
    { label: "MRR", cell: (r) => money(mrr(data.subscriptions, today, r.id)) },
    { label: "Net this year", cell: (r) => money(totals(data.transactions, `${today.slice(0, 4)}-01-01`, today, r.id).net) },
  ],
  contacts: [
    { label: "Last contact", plain: true, cell: (r) => {
      const last = lastTouch(data.activities, { contactId: r.id });
      return last ? `${plural(daysBetween(last, today), "day")} ago` : "never";
    } },
  ],
};

async function importContactsCsv(event, status) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const rows = parseCsv(await file.text());
    if (!rows.length) throw new Error("The file has no rows.");
    if (!confirm(`Import ${rows.length} rows as contacts? Rows whose email already exists are skipped. A backup is saved first.`)) return;
    const result = await api("POST", "/api/import/contacts", { rows });
    importNote = `Added ${result.added}, skipped ${result.skipped} that already existed.`;
    await refresh();
  } catch (e) {
    status.textContent = e.message;
  }
}

function moduleView(name) {
  const def = entities[name];
  const fields = def.fields.filter((f) => f.list !== false);
  const hasBusiness = def.fields.some((f) => f.type === "business");
  const body = h("div", {});
  const draw = () => {
    const rows = (hasBusiness ? inFilter(data[name]) : data[name]).filter((r) =>
      def.fields.map((f) => cellValue(f, r[f.name])).join(" ").toLowerCase().includes(search.toLowerCase()));
    const extra = (extraColumns[name] ?? []).map((x) => ({ label: x.label, num: !x.plain }));
    body.replaceChildren(rows.length
      ? table([...fields.map((f) => ({ label: f.label, num: f.type === "money" || f.type === "int" })), ...extra], rows.map((r) =>
          h("tr", {},
            fields.map((f, i) => {
              const text = cellValue(f, r[f.name]);
              return h("td", { class: f.type === "money" || f.type === "int" ? "num" : undefined },
                i === 0 ? h("button", { class: "row", type: "button", onclick: () => edit(name, r) }, text || "(open)") : f.type === "select" ? h("span", { class: "tag" }, text) : text);
            }),
            (extraColumns[name] ?? []).map((x) => h("td", { class: x.plain ? undefined : "num" }, x.cell(r))))))
      : empty(search ? "No matches." : `No records yet. Add your first ${def.one}.`));
  };
  draw();
  const status = h("p", { role: "status", class: "note" }, importNote);
  importNote = "";
  const picker = h("input", { type: "file", accept: ".csv,text/csv", hidden: true, "aria-label": "Import contacts from CSV", onchange: (e) => importContactsCsv(e, status) });
  const current = mrr(data.subscriptions, today, filter || undefined);
  return [
    header(def.title,
      hasBusiness && businessFilter(),
      h("input", { type: "search", placeholder: "Search", "aria-label": "Search", value: search, oninput: (e) => { search = e.target.value; draw(); } }),
      name === "contacts" && h("button", { type: "button", class: "quiet", onclick: () => picker.click() }, "Import CSV"),
      h("a", { class: "button quiet", href: `/api/export/${name}.csv` }, "CSV"),
      h("button", { type: "button", onclick: () => edit(name) }, `New ${def.one}`)),
    def.note && h("p", { class: "note" }, def.note),
    name === "contacts" && [picker, h("p", { class: "note" }, "Import: a CSV with a header row. Recognised columns: Name, Company, Role, Email, Phone, Source, Outreach, Note. A new company name creates the company."), status],
    name === "subscriptions" && h("div", { class: "stats" }, stat("MRR today", money(current)), stat("ARR (MRR × 12)", money(current * 12))),
    name === "goals" && inFilter(data.goals).length > 0 && h("section", { class: "panel" }, inFilter(data.goals).map(progress)),
    body,
  ];
}

function dataView() {
  const status = h("p", { role: "status" });
  const restore = async (event) => {
    const file = event.target.files[0];
    if (!file || !confirm("Replace ALL current data with this file? A backup copy is saved first.")) return;
    try {
      await api("POST", "/api/import", JSON.parse(await file.text()));
      await load();
      status.textContent = "Restored.";
    } catch (e) {
      status.textContent = e.message;
    }
    event.target.value = "";
  };
  return [
    header("Backup and export"),
    panel("Export", h("p", {}, "Everything as one JSON file. Each module also has a CSV button."), h("a", { class: "button", href: "/api/export.json" }, "Download JSON")),
    panel("Restore", h("p", {}, "Load a JSON file exported from this app."), h("input", { type: "file", accept: "application/json", "aria-label": "Restore from JSON", onchange: restore }), status),
  ];
}

const pages = [
  ["dashboard", "Dashboard"], ["crm", "CRM"], ["companies"], ["contacts"], ["deals"], ["activities"], ["businesses"], ["transactions"], ["subscriptions"], ["pnl", "Profit and loss"], ["goals"],
  ["milestones"], ["tasks"], ["ideas"], ["leads"], ["decisions"], ["reviews"], ["data", "Backup and export"],
];
const route = () => {
  const r = location.hash.slice(1);
  return pages.some(([id]) => id === r) ? r : "dashboard";
};

function render() {
  const current = route();
  $("nav").replaceChildren(...pages.map(([id, label]) =>
    h("a", { href: `#${id}`, "aria-current": id === current ? "page" : undefined }, label ?? entities[id].title)));
  const view = current === "dashboard" ? dashboard() : current === "crm" ? crm() : current === "pnl" ? profitAndLoss() : current === "data" ? dataView() : moduleView(current);
  $("view").replaceChildren(...view.flat(Infinity).filter(Boolean));
  document.querySelector("nav [aria-current]")?.scrollIntoView({ inline: "nearest", block: "nearest" });
}
async function refresh() {
  await load();
  render();
}

function applyTheme(theme) {
  if (theme) document.documentElement.dataset.theme = theme;
  const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  $("theme").textContent = dark ? "Light mode" : "Dark mode";
}
function toggleTheme() {
  const next = $("theme").textContent === "Dark mode" ? "dark" : "light";
  localStorage.setItem("theme", next);
  applyTheme(next);
}

applyTheme(localStorage.getItem("theme"));
$("theme").addEventListener("click", toggleTheme);
addEventListener("hashchange", () => { search = ""; render(); });
refresh().catch((e) => $("view").replaceChildren(h("p", { class: "bad" }, e.message)));
