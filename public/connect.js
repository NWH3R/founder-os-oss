/* Your apps and other services: who is on now, their figures, managing them, and the integrations. */

import { connectPrompt, destinations, eventTypes, promptTools, sources } from "/integrations.js";
import { logos } from "/logos.js";
import { addDays, day } from "/metrics.js";
import { contactFacts, history } from "/records.js";
import { ago, api, app, button, choice, closeDialog, copy, dot, facts, groupList, h, icon, join, linkButton, money, openDialog, pageBar, plural, row, say, section, table, word } from "/ui.js";

let state = null; // { ready, items, changes } from the server, never with keys
let problem = "";
const live = new Map(); // connection id -> { metrics, people, events, actions, at }, or with an error. Memory only: people are not stored.
const busy = new Set();
let tool = Object.keys(promptTools)[0];
let managing = true; // which prompt is shown

const isSource = (item) => Object.hasOwn(sources, item.kind);
const isApp = (item) => item.kind === "app";
const define = (kind) => sources[kind] ?? destinations[kind];
const lower = (text) => text.toLowerCase();
const number = new Intl.NumberFormat("en-IE");
const figure = ({ value, unit }) => (unit === "count" ? number.format(value) : unit === "pct" ? `${number.format(value)}%` : money(value, unit));
/** The service's own logo, or an icon where there is no brand. The name is always written beside it. */
const logo = (kind) => (logos[kind] ? h("img", { class: "logo", src: logos[kind], alt: "" }) : icon({ app: "apps", inbound: "in" }[kind] ?? "bolt"));

async function reload() {
  try {
    state = await api("GET", "/api/integrations");
    problem = "";
  } catch (e) {
    problem = e.message;
  }
  app.render();
  sync();
}
/** Loads the connections and keeps your own apps up to date while the window is visible. */
export function startConnections() {
  reload();
  setInterval(() => document.hidden || sync(), 15_000);
}
/** Fetches what is older than its limit: your own apps every minute, other services every five while Apps is open. */
function sync(force) {
  for (const { id, kind } of (state?.items ?? []).filter(isSource)) {
    const now = live.get(id);
    const due = force || !now || now.stale || Date.now() - now.at > (kind === "app" ? 55_000 : 295_000);
    if (!due || busy.has(id) || (kind !== "app" && app.page !== "apps")) continue;
    busy.add(id);
    api("POST", `/api/integrations/${id}/sync`)
      .then((snapshot) => live.set(id, { ...snapshot, at: Date.now() }), (e) => live.set(id, { ...live.get(id), stale: false, error: e.message, at: Date.now() }))
      .then(() => { busy.delete(id); app.render(true); });
  }
}

// ---- People

const online = (p) => Boolean(p.last_seen_at) && Date.now() - Date.parse(p.last_seen_at) < 5 * 60_000;
const peopleIn = (items) => items.flatMap((item) => (live.get(item.id)?.people ?? []).map((p) => ({ item, p, on: online(p) })));
const allApps = () => (state?.items ?? []).filter(isApp);
/** The sources of the business chosen in the sidebar. */
const shown = () => (state?.items ?? []).filter((i) => isSource(i) && (!app.filter || i.business_id === app.filter));
const metricsOf = (item) => live.get(item.id)?.metrics ?? item.metrics;

export const hasApp = () => !state || allApps().length > 0;
/** Where in your apps the person with this email is. */
export const presence = (email) => (email ? peopleIn(allApps()).filter(({ p }) => lower(p.email) === lower(email)) : []);
export const onNow = () => shown().filter((i) => isApp(i) && live.has(i.id)).reduce((sum, item) => sum + (metricsOf(item).find((m) => m.key === "active_now")?.value ?? peopleIn([item]).filter((x) => x.on).length), 0);

const contactOf = (p) => p.email && app.data.contacts.find((c) => c.email && lower(c.email) === lower(p.email));
const nameOf = (p) => p.name || p.email || "Unnamed";
/** The address of a person's page. Apps may give no id, and an email does not belong in an address. */
function keyOf({ item, p }) {
  let n = 5381;
  for (const c of `${p.id}|${p.email}|${p.name}`) n = ((n * 33) ^ c.codePointAt(0)) >>> 0;
  return `${item.id}-${n.toString(36)}`;
}
async function addContacts(item, people) {
  if (people.length > 1 && !confirm(`Add ${people.length} people to your contacts? Existing emails are skipped.`)) return;
  try {
    const { added } = await api("POST", "/api/import/contacts", { rows: people.map((p) => ({ name: nameOf(p), email: p.email, source: "inbound", note: `From ${item.name}` })) });
    await app.refresh();
    say(`Added ${added} to your contacts.`);
  } catch (e) {
    say(e.message, { bad: true });
  }
}

// ---- Managing

/** What this person's app allows for them right now. */
const actionsFor = (item, p) => (item.config.manage && p.id ? (live.get(item.id)?.actions ?? []).filter((a) => a.target === "person" && (!p.actions || p.actions.includes(a.id))) : []);
export const personActions = (item, p) => {
  const actions = actionsFor(item, p);
  return actions.length > 0 && h("div", { class: "do", role: "group", "aria-label": item.name }, actions.map((a) =>
    h("button", { type: "button", class: a.danger && "late", onclick: () => actionDialog([item], p, a) }, icon(a.danger ? "person" : "bolt"), a.label)));
};
/** Actions on whole apps. The same action in several apps is one entry, if it asks for the same details. */
function appActions(items) {
  const same = (a) => JSON.stringify([a.id, a.fields]);
  const found = new Map();
  for (const item of items.filter((i) => i.config.manage)) {
    for (const a of live.get(item.id)?.actions ?? []) {
      if (a.target !== "app") continue;
      if (!found.has(same(a))) found.set(same(a), { ...a, items: [] });
      found.get(same(a)).items.push(item);
    }
  }
  return [...found.values()];
}
const manageButton = (items) => appActions(items).length > 0 && button(items.length === 1 ? "Manage app" : "Manage apps", () => actionDialog(items));

/** Runs one action for a person in one app, or for one or more whole apps. */
function actionDialog(items, person, chosen) {
  const actions = chosen ? [{ ...chosen, items }] : appActions(items);
  let [current] = actions;
  let requests = new Map(); // app id -> request id, kept while the details stay the same, so trying again cannot do it twice
  const details = h("div", { class: "fields" });
  const results = h("ul", { class: "results", role: "status" });
  const go = h("button", {});
  const draw = () => {
    requests = new Map();
    results.replaceChildren();
    go.textContent = current.label;
    go.className = current.danger ? "b danger" : "b main";
    details.replaceChildren(...[
      current.description && h("p", { class: "wide" }, current.description),
      ...current.fields.map((f) => h("label", { for: `a-${f.name}`, class: "wide" }, f.label + (f.optional ? " (optional)" : ""),
        f.type === "select" ? h("select", { id: `a-${f.name}`, name: f.name, required: !f.optional }, h("option", { value: "" }, "Choose"), f.options.map((o) => h("option", { value: o }, o)))
          : h("input", { id: `a-${f.name}`, name: f.name, type: f.type, step: f.type === "number" && "any", maxlength: 500, required: !f.optional, autocomplete: "off" }))),
      !person && items.length > 1 && h("fieldset", { class: "wide" }, h("legend", {}, "In these apps"), current.items.map((i) => h("label", {}, h("input", { type: "checkbox", name: "apps", value: i.id }), i.name))),
    ].filter(Boolean));
  };
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const targets = person || items.length === 1 ? items : current.items.filter((i) => form.getAll("apps").includes(String(i.id)));
    if (!targets.length) return void results.replaceChildren(h("li", { class: "late" }, "Choose at least one app."));
    if ((current.danger || targets.length > 1) && !confirm(`${current.label}${person ? `: ${nameOf(person)}` : ""}\nIn: ${targets.map((i) => i.name).join(", ")}`)) return;
    const input = Object.fromEntries(current.fields.map((f) => [f, form.get(f.name)]).filter(([, v]) => v !== "").map(([f, v]) => [f.name, f.type === "number" ? Number(v) : v]));
    go.disabled = true;
    const outcome = await Promise.all(targets.map(async (item) => {
      if (requests.get(item.id) === "done") return { item, ok: true, message: "Already done" };
      if (!requests.has(item.id)) requests.set(item.id, crypto.randomUUID());
      try {
        const { message } = await api("POST", `/api/integrations/${item.id}/run`, { action: current.id, person_id: person?.id ?? null, input, request_id: requests.get(item.id) });
        requests.set(item.id, "done");
        live.set(item.id, { ...live.get(item.id), stale: true });
        return { item, ok: true, message: message || "Done" };
      } catch (e) {
        return { item, ok: false, message: e.message };
      }
    }));
    results.replaceChildren(...outcome.map((o) => h("li", { class: o.ok ? "ok" : "late" }, `${o.item.name}: ${o.message}`)));
    go.disabled = outcome.every((o) => o.ok);
    if (!go.disabled) go.textContent = "Try again";
    await reload();
  };
  const changed = (e) => {
    if (e.target.name === "action") return;
    if (e.target.name !== "apps") requests.clear();
    go.disabled = false;
    go.textContent = current.label;
  };
  draw();
  openDialog(chosen ? chosen.label : items.length === 1 ? `Manage ${items[0].name}` : "Manage apps",
    person && h("p", {}, join(nameOf(person), person.name && person.email, items[0].name)),
    h("form", { onsubmit: submit, oninput: changed },
      actions.length > 1 && h("div", { class: "fields" }, h("label", { for: "a-action", class: "wide" }, "Action", h("select", { id: "a-action", name: "action", onchange: (e) => { current = actions[e.target.selectedIndex]; go.disabled = false; draw(); } }, actions.map((a) => h("option", {}, a.label))))),
      details, results, h("div", { class: "acts" }, go, button("Close", closeDialog))));
}

// ---- Apps

const headline = [["active_now", "On now"], ["users_new_24h", "New today"], ["users_total", "Users"], ["paying_customers", "Paying"], ["mrr_cents", "A month"]];
const metric = (item, key) => metricsOf(item).find((m) => m.key === key);
/** Adds a figure up over several apps. Currencies are never added together. */
function together(items, key) {
  const sums = new Map();
  for (const m of items.map((i) => metric(i, key)).filter(Boolean)) sums.set(m.unit, (sums.get(m.unit) ?? 0) + m.value);
  return [...sums].map(([unit, value]) => figure({ value, unit })).join(", ");
}
const statusOf = (now) => (now?.error ? h("span", { class: "late" }, `Not up to date: ${now.error}`) : now ? `Updated ${new Date(now.at).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit" })}.` : "Fetching the latest figures.");
const log = (title, rows) => rows.length > 0 && section(title, h("ul", { class: "log" }, rows.map(([at, text, more, bad]) =>
  h("li", {}, h("span", {}, at && ago(at)), icon("bolt"), h("div", {}, text, more && h("p", { class: bad && "late" }, more))))));
const latest = (items) => log("Latest", items.flatMap((item) => (live.get(item.id)?.events ?? []).map((e) => [e.at, e.text || word(e.type), join(items.length > 1 && item.name, !isApp(item) && e.type)]))
  .sort(([a], [b]) => (b ?? "").localeCompare(a ?? "")).slice(0, 20));
const changes = (items, person) => log("Changes made from here", state.changes.filter((c) => items.some((i) => i.id === c.integration_id) && (!person || c.person_id === person.id)).slice(0, 10).map((c) => {
  const now = live.get(c.integration_id);
  const who = c.person_id && !person && (now?.people?.find((p) => p.id === c.person_id)?.name || `user ${c.person_id}`);
  return [c.at, join(now?.actions?.find((a) => a.id === c.action)?.label ?? c.action, who, items.length > 1 && items.find((i) => i.id === c.integration_id).name), c.ok === null ? "Interrupted. Check the app." : c.message || (c.ok ? "Done" : "Failed"), !c.ok];
}));

function overview(items) {
  const apps = items.filter(isApp);
  const services = items.filter((i) => !isApp(i));
  const columns = headline.filter(([key]) => apps.some((i) => metric(i, key)));
  return [pageBar([apps.length ? "All apps" : "Services"], button("Refresh", () => sync(true)), manageButton(apps)),
    h("div", { class: "body" }, h("div", { class: "wide" }, h("h1", {}, apps.length ? "All apps" : "Services"),
      apps.length > 0 && [h("p", { class: "why" }, "Someone who uses two apps is counted in both."),
        table(["App", ...columns.map(([, label]) => label)], [
          ...apps.map((i) => [h("a", { href: `#apps/${i.id}` }, i.name, live.get(i.id)?.error && h("span", { class: "late" }, " not up to date")), ...columns.map(([key]) => (metric(i, key) ? figure(metric(i, key)) : ""))]),
          ...(apps.length > 1 ? [[h("b", {}, "Together"), ...columns.map(([key]) => together(apps, key))]] : []),
        ])],
      services.length > 0 && section("Other services", h("ul", {}, services.map((i) => h("li", {}, row({ href: `#apps/${i.id}`, mark: logo(i.kind), title: i.name, sub: metricsOf(i).map((m) => `${m.label} ${figure(m)}`).join(", ") }))))),
      latest(items), changes(items)))];
}
function itemPage(item) {
  const back = (days) => item.days.findLast((d) => d.day <= addDays(app.today, -days));
  const earlier = [["A week ago", back(7)], ["4 weeks ago", back(28)]].filter(([, d]) => d);
  const strangers = peopleIn([item]).map((x) => x.p).filter((p) => p.email && !contactOf(p));
  return [pageBar([app.data.businesses.find((b) => b.id === item.business_id)?.name, item.name]),
    h("div", { class: "body" }, h("div", { class: "wide" }, h("h1", { tabindex: -1 }, item.name), h("p", { class: "why" }, statusOf(live.get(item.id))),
      h("div", { class: "acts" }, manageButton([item]), button("Refresh", () => sync(true)), strangers.length > 0 && button(`Add ${plural(strangers.length, "person", "people")} to contacts`, () => addContacts(item, strangers)), linkButton("Connection", `#integrations/${item.id}`, "plug")),
      metricsOf(item).length > 0 && table(["Figure", "Now", ...earlier.map(([label]) => label)], metricsOf(item).map((m) => [m.label, figure(m), ...earlier.map(([, d]) => (typeof d[m.key] === "number" ? figure({ ...m, value: d[m.key] }) : ""))])),
      latest([item]), changes([item])))];
}
function personPage({ item, p, on }) {
  const contact = contactOf(p);
  const [first, ...others] = actionsFor(item, p).toSorted((a, b) => a.danger - b.danger);
  const act = (a, look) => button(a.label, () => actionDialog([item], p, a), { look: a.danger ? "late" : look });
  const joined = p.created_at && `Joined ${day(p.created_at.slice(0, 10), app.today)}`;
  return [pageBar([item.name, "Person"]),
    h("div", { class: "body" }, h("div", {}, h("h1", { tabindex: -1 }, nameOf(p)),
      h("p", { class: "why" }, on ? [dot(), `On ${item.name} now. `] : p.last_seen_at && `Last seen ${ago(p.last_seen_at)}. `, join(joined, p.plan && `${p.plan} plan`, p.status && !/^active$/i.test(p.status) && p.status)),
      h("div", { class: "acts" }, first && act(first, "main"), others.map((a) => act(a)), !contact && p.email && button("Add to contacts", () => addContacts(item, [p]), { icon: "plus" })),
      changes([item], p), contact ? history({ contact }) : p.email && h("p", { class: "text" }, "Not in your contacts yet. Add them to keep notes and plan what comes next.")),
    contact ? contactFacts(contact) : h("aside", {}, h("h2", {}, "Details"), facts([["Email", p.email], ["Plan", p.plan], ["Status", p.status && word(p.status)], ["Last seen", p.last_seen_at && ago(p.last_seen_at)]])))];
}

const loading = () => h("p", { class: problem ? "none late" : "none wait" }, problem || "Loading.");
export const appsView = {
  search: "Name, email, plan or app",
  rows() {
    if (!state) return loading();
    const items = shown();
    if (!items.length) return h("p", { class: "none" }, app.filter ? "No app of this business is connected." : "No app connected yet.");
    const text = lower(app.query.trim());
    const people = peopleIn(items).filter(({ item, p }) => lower(`${p.name} ${p.email} ${p.plan} ${item.name}`).includes(text)).sort((a, b) => (b.p.last_seen_at ?? "").localeCompare(a.p.last_seen_at ?? ""));
    const person = (x) => row({ href: `#apps/${keyOf(x)}`, mark: x.on && dot(), title: nameOf(x.p), sub: x.p.name && x.p.email, side: [x.item.name, x.on ? x.p.plan : x.p.last_seen_at ? ago(x.p.last_seen_at) : x.p.created_at && `Joined ${ago(x.p.created_at)}`] });
    const apps = items.filter(isApp).length;
    return [
      !text && h("ul", {}, h("li", {}, row({ href: "#apps/all", mark: icon("apps"), title: items.length === 1 ? items[0].name : apps ? "All apps" : "Services", sub: join(apps > 0 && plural(apps, "app"), items.length > apps && plural(items.length - apps, "other service")) }))),
      groupList([{ name: "On now", items: people.filter((x) => x.on).map(person) }, { name: "Earlier", items: people.filter((x) => !x.on).map(person) }]),
      !people.length && h("p", { class: "none" }, text ? "Nobody matches." : items.some((i) => !live.has(i.id)) ? "Fetching people." : apps > 0 && "No people yet."),
    ];
  },
  page(key) {
    if (!state) return [pageBar(["Apps"]), loading()];
    const items = state.items.filter(isSource);
    const item = items.find((i) => String(i.id) === key);
    if (item) return itemPage(item);
    const found = key.includes("-") && peopleIn(items).find((x) => keyOf(x) === key);
    if (found) return personPage(found);
    return shown().length === 1 ? itemPage(shown()[0]) : overview(shown());
  },
  empty: () => [pageBar(["Apps"]), state && h("div", { class: "body" }, h("div", {}, h("h1", {}, "See who is using your app"),
    h("p", { class: "why" }, "Connect your app to watch users, sign-ups and revenue here, or add a service such as Stripe or PostHog."),
    h("div", { class: "acts" }, linkButton("Connect your app", "#integrations/app", "plug", "main"), linkButton("All integrations", "#integrations"))))],
};

// ---- Integrations

function input(f) {
  const common = { id: `c-${f.name}`, name: f.name, required: !f.optional };
  const control = f.options ? h("select", common, f.options.map((o) => h("option", { value: o }, o.toUpperCase())))
    : h("input", { ...common, type: f.secret ? "password" : "text", autocomplete: f.secret ? "new-password" : "off", spellcheck: "false", placeholder: f.placeholder });
  return h("label", { for: `c-${f.name}`, class: "wide" }, f.label + (f.optional ? " (optional)" : ""), control, f.help && h("small", {}, f.help));
}

/** The form for a new connection (no `item`), or for the name, business and events of an existing one. */
function connectForm(kind, item) {
  const def = define(kind);
  const label = item ? "Save" : "Connect";
  const error = h("p", { class: "late wide", role: "alert" });
  const save = h("button", { class: "b main" }, label);
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const body = { kind, name: form.get("connection"), business_id: Number(form.get("business")) || null, events: form.getAll("events"), fields: Object.fromEntries(def.fields.map((f) => [f.name, form.get(f.name) ?? ""])) };
    if (item) body.fields = kind === "app" && form.get("manage_key") ? { manage_key: form.get("manage_key") } : undefined;
    save.disabled = true;
    save.textContent = item ? "Saving" : "Checking";
    error.textContent = "";
    try {
      const saved = await api(item ? "PUT" : "POST", `/api/integrations${item ? `/${item.id}` : ""}`, body);
      if (saved.metrics) live.set(saved.id, { ...saved, at: Date.now() });
      event.target.reset();
      await reload();
      if (!item) app.go(Object.hasOwn(sources, kind) ? `#apps/${saved.id}` : `#integrations/${saved.id}`);
      say(item ? "Saved." : "Connected.");
    } catch (e) {
      error.textContent = e.message;
    }
    save.disabled = false;
    save.textContent = label;
  };
  return h("form", { class: "fields", onsubmit: submit },
    !item ? def.fields.map(input) : kind === "app" && input({ ...def.fields.find((f) => f.name === "manage_key"), help: item.config.manage ? "Managing is on. Leave empty to keep the current key." : "The value of FOUNDER_OS_MANAGE_KEY in your app. Turns on managing." }),
    Object.hasOwn(destinations, kind) && h("fieldset", { class: "wide" }, h("legend", {}, "Send when"), Object.entries(eventTypes).map(([id, text]) =>
      h("label", {}, h("input", { type: "checkbox", name: "events", value: id, checked: (item?.events ?? ["contact.created", "deal.stage_changed", "deal.won"]).includes(id) }), text)),
      h("small", {}, def.data ? "Sends the whole record, including names, emails and notes, to this service." : "Sends one line of text with names and amounts to this service.")),
    h("label", { for: "c-connection" }, "Name", h("input", { id: "c-connection", name: "connection", value: item?.name ?? (kind === "app" ? "" : def.name), placeholder: kind === "app" && "Your app's own name", maxlength: 80, required: kind !== "app" || Boolean(item), autocomplete: "off" })),
    Object.hasOwn(sources, kind) && app.data.businesses.length > 0 && h("label", { for: "c-business" }, "Business",
      h("select", { id: "c-business", name: "business" }, h("option", { value: "" }, "None"), app.data.businesses.map((b) => h("option", { value: b.id, selected: b.id === (item ? item.business_id : app.filter) }, b.name)))),
    error, h("div", { class: "acts wide" }, save));
}

const servicePage = (kind) => [pageBar(["Integrations", define(kind).name]), h("div", { class: "body" }, h("div", {},
  h("h1", {}, logo(kind), define(kind).name), h("p", { class: "why" }, define(kind).gives ?? "Receives events from Founder OS"), connectForm(kind)))];

function appPage() {
  const prompt = h("pre", { tabindex: 0, "aria-label": "Prompt" }, connectPrompt(tool, managing));
  const redraw = () => { prompt.textContent = connectPrompt(tool, managing); };
  return [pageBar(["Integrations", "Connect your app"]), h("div", { class: "body" }, h("div", {}, h("h1", {}, "Connect your app"),
    h("ol", { class: "steps" },
      h("li", {}, h("h2", {}, "Paste this prompt into your coding tool, opened in your app"),
        choice("What Founder OS may do", [[true, "Read and manage"], [false, "Read only"]], managing, (v) => { managing = v; redraw(); }),
        choice("Your coding tool", Object.keys(promptTools).map((name) => [name, name]), tool, (v) => { tool = v; redraw(); }),
        prompt, button("Copy prompt", (e) => copy(connectPrompt(tool, managing), e.currentTarget), { look: "main" })),
      h("li", {}, h("h2", {}, "Add the keys to your hosting and deploy"),
        h("p", {}, "The prompt creates FOUNDER_OS_KEY, and FOUNDER_OS_MANAGE_KEY for managing, and tells you where it saved them. Add the same values to your hosting provider's environment variables. An app running on this computer needs no deployment.")),
      h("li", {}, h("h2", {}, "Enter the address and keys"), connectForm("app")))))];
}

const example = `POST ${location.origin}/api/in
Authorization: Bearer <your key>
Content-Type: application/json

{ "type": "contact", "name": "Ada Example", "email": "ada@example.com", "company": "Example Ltd" }

type: contact, company, deal, activity, task, idea or lead`;
const howToUse = () => section("How to use it", h("pre", { tabindex: 0, "aria-label": "Example request" }, example));
const reach = () => (["localhost", "127.0.0.1"].includes(location.hostname) ? "This copy runs on your computer, so only tools on this computer can reach it. Zapier and Make need the Cloudflare version." : "Lets Zapier, Make or your own code add records.");
function keyPage() {
  const error = h("p", { class: "late wide", role: "alert" });
  const submit = async (event) => {
    event.preventDefault();
    try {
      const { key } = await api("POST", "/api/integrations/key", { name: new FormData(event.target).get("connection") });
      event.target.reset();
      openDialog("Copy your key now", h("p", {}, "It is shown once. Anyone who has it can add records to your CRM, but cannot read anything."),
        h("pre", { tabindex: 0, "aria-label": "Key" }, key), h("div", { class: "acts" }, button("Copy key", (e) => copy(key, e.currentTarget), { look: "main" }), button("Done", closeDialog)));
      await reload();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return [pageBar(["Integrations", "Incoming key"]), h("div", { class: "body" }, h("div", {}, h("h1", {}, "New incoming key"), h("p", { class: "why" }, reach()),
    h("form", { class: "fields", onsubmit: submit }, h("label", { for: "c-connection", class: "wide" }, "Name", h("input", { id: "c-connection", name: "connection", placeholder: "Zapier", required: true, maxlength: 80, autocomplete: "off" })), error,
      h("div", { class: "acts wide" }, h("button", { class: "b main" }, "Create key"))), howToUse()))];
}

const inbound = (item) => item.kind === "inbound";
const purpose = (item) => (inbound(item) ? "Adds records to your CRM" : isSource(item) ? sources[item.kind].name + (item.config.manage ? ", read and manage" : "") : destinations[item.kind].name);
function connectionPage(item) {
  const act = (work, done) => async (event) => {
    const target = event.currentTarget;
    target.disabled = true;
    await work().then(() => done && say(done), (e) => say(e.message, { bad: true }));
    target.disabled = false;
  };
  const remove = async () => {
    if (!confirm(`Remove ${item.name}? Its stored key and history are deleted.${inbound(item) ? " Tools using this key stop working." : ""}`)) return;
    await api("DELETE", `/api/integrations/${item.id}`);
    live.delete(item.id);
    app.go("#integrations");
    await reload();
  };
  return [pageBar(["Integrations", item.name]), h("div", { class: "body" }, h("div", {}, h("h1", { tabindex: -1 }, logo(item.kind), item.name),
    h("p", { class: "why" }, `${purpose(item)}. `, item.last_error ? h("span", { class: "late" }, item.last_error) : item.last_at ? `${inbound(item) ? "Used" : "Worked"} ${ago(item.last_at)}.` : "Not used yet."),
    h("div", { class: "acts" }, isSource(item) && linkButton("Open in Apps", `#apps/${item.id}`, "apps"),
      Object.hasOwn(destinations, item.kind) && button("Send test", act(() => api("POST", `/api/integrations/${item.id}/test`), item.kind === "zapier" ? "Sent. Zapier accepts any address, so check that your Zap received it." : "Test sent.")),
      button("Remove", act(remove), { look: "late" })),
    inbound(item) ? howToUse() : section("Settings", connectForm(item.kind, item))))];
}

export const integrationsView = {
  search: "Search integrations",
  rows() {
    if (!state) return loading();
    const text = lower(app.query.trim());
    const hit = (...words) => lower(words.join(" ")).includes(text);
    const catalogue = Object.entries({ ...sources, ...destinations }).filter(([kind, d]) => kind !== "app" && hit(d.name, d.category, d.gives ?? ""));
    const own = [["app", "apps", "Connect your app", "Users, who is on now, revenue"], ["key", "in", "Incoming key", "Lets other tools add records"]].filter(([, , title, sub]) => hit(title, sub));
    const groups = [
      { name: "Connected", items: state.items.filter((i) => hit(i.name, purpose(i))).map((i) => row({ href: `#integrations/${i.id}`, mark: logo(i.kind), title: i.name, sub: purpose(i), side: [i.last_error ? "Failed" : i.last_at ? ago(i.last_at) : "Not used yet"], late: Boolean(i.last_error) })) },
      { name: "Your own", items: own.map(([key, mark, title, sub]) => row({ href: `#integrations/${key}`, mark: icon(mark), title, sub })) },
      ...[...new Set(catalogue.map(([, d]) => d.category))].map((name) => ({ name, items: catalogue.filter(([, d]) => d.category === name).map(([kind, d]) =>
        row({ href: `#integrations/${kind}`, mark: logo(kind), title: d.name, sub: d.gives ?? (d.data ? "Starts a workflow with the record" : "Sends you a message") })) })),
    ];
    return [!state.ready && h("p", { class: "none late" }, "Keys cannot be stored yet: set the SECRETS_KEY secret first. See docs/integrations.md."),
      groupList(groups), !groups.some((g) => g.items.length) && h("p", { class: "none" }, "Nothing by that name. Zapier, Make and n8n connect thousands of other apps.")];
  },
  page(key) {
    const item = state?.items.find((i) => String(i.id) === key);
    if (item) return connectionPage(item);
    if (key === "key") return keyPage();
    if (!state && Number(key)) return [pageBar(["Integrations"]), loading()];
    return key !== "app" && define(key) ? servicePage(key) : appPage();
  },
  empty: () => appPage(),
};
