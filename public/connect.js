import { connectPrompt, destinations, eventTypes, promptTools, sources } from "/integrations.js";
import { $, api, avatar, empty, h, header, panel, plural } from "/ui.js";

/* The Live and Integrations pages. `app` is what app.js shares: { data, edit, render, refresh }. */

let state = null; // { ready, items } from the server, never with keys
let problem = "";
const live = new Map(); // connection id -> { metrics, people, events, at } or { error, at }. Memory only: people are not stored.
const busy = new Set();
let tool = Object.keys(promptTools)[0];
let query = "";
let shared = null;

const isSource = (item) => Object.hasOwn(sources, item.kind);
const define = (kind) => sources[kind] ?? destinations[kind];
const number = new Intl.NumberFormat("en-IE");
function figure({ value, unit }) {
  if (unit === "count") return number.format(value);
  if (unit === "pct") return `${number.format(value)}%`;
  const f = new Intl.NumberFormat("en-IE", { style: "currency", currency: unit });
  return f.format(value / 10 ** f.resolvedOptions().maximumFractionDigits);
}
function ago(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 0) return new Date(iso).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${plural(Math.floor(minutes / 60), "hour")} ago`;
  return `${plural(Math.floor(minutes / 1440), "day")} ago`;
}
const online = (p) => p.last_seen_at && Date.now() - Date.parse(p.last_seen_at) < 5 * 60_000;

async function reload(app) {
  try {
    state = await api("GET", "/api/integrations");
    problem = "";
  } catch (e) {
    problem = e.message;
  }
  app.render();
}

// ---- Live

/** Fetches what is older than its limit: your own app every minute, other services every five. */
function syncDue(app, force = false) {
  for (const item of state?.items.filter(isSource) ?? []) {
    const age = Date.now() - (live.get(item.id)?.at ?? 0);
    if (busy.has(item.id) || (!force && age < (item.kind === "app" ? 55_000 : 295_000))) continue;
    busy.add(item.id);
    api("POST", `/api/integrations/${item.id}/sync`)
      .then((snapshot) => live.set(item.id, { ...snapshot, at: Date.now() }), (e) => live.set(item.id, { ...live.get(item.id), error: e.message, at: Date.now() }))
      .then(() => {
        busy.delete(item.id);
        document.querySelector(`[data-connection="${item.id}"]`)?.replaceWith(liveCard(app, item));
      });
  }
}

/** The last 30 days as a thin line, only once there are two days to compare. */
function sparkline(values) {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(26 - ((v - low) / span) * 22).toFixed(1)}`).join(" ");
  return h("svg", { class: "spark", viewBox: "0 0 100 28", preserveAspectRatio: "none", "aria-hidden": "true" }, h("polyline", { points }));
}

function liveCard(app, item) {
  const now = live.get(item.id);
  const metrics = now?.metrics ?? item.metrics;
  const people = [...(now?.people ?? [])].sort((a, b) => (b.last_seen_at ?? "").localeCompare(a.last_seen_at ?? ""));
  const events = now?.events ?? [];
  const known = new Map(app.data.contacts.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c]));
  const fresh = people.filter((p) => p.email && !known.has(p.email.toLowerCase()));
  const add = async (list) => {
    if (list.length > 1 && !confirm(`Add ${list.length} people to your contacts? Existing emails are skipped.`)) return;
    try {
      await api("POST", "/api/import/contacts", { rows: list.map((p) => ({ name: p.name || p.email, email: p.email, source: "inbound", note: `From ${item.name}` })) });
      await app.refresh();
    } catch (e) {
      alert(e.message);
    }
  };
  const status = now?.error
    ? h("span", { class: "status bad" }, h("i", {}), now.error)
    : now ? h("span", { class: "status good" }, h("i", {}), `Updated ${new Date(now.at).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit" })}`)
      : h("span", { class: "status" }, h("i", {}), "Fetching");
  return h("section", { class: "panel live", "data-connection": item.id, "aria-label": item.name, "aria-live": "off" },
    h("div", { class: "live-head" }, avatar(item.name), h("div", { class: "li-main" }, h("h2", {}, item.name), status),
      fresh.length > 1 && h("button", { type: "button", class: "quiet", onclick: () => add(fresh) }, `Add ${fresh.length} to contacts`)),
    metrics.length > 0 && h("div", { class: "figures" }, metrics.map((m) => h("div", { class: "figure" },
      h("div", { class: "label" }, m.label), h("div", { class: "value" }, figure(m)),
      sparkline(item.days.map((d) => d[m.key]).filter((v) => typeof v === "number"))))),
    (people.length > 0 || events.length > 0) && h("div", { class: "live-lists" },
      people.length > 0 && h("div", {}, h("h3", {}, people.some(online) ? `${people.filter(online).length} on now` : "People"),
        h("ul", { class: "list people" }, people.map((p) => {
          const contact = known.get(p.email.toLowerCase());
          return h("li", {},
            h("span", { class: online(p) ? "seat on" : "seat" }, avatar(p.name || p.email)),
            h("div", { class: "li-main" }, h("div", { class: "who" }, p.name || p.email || "Unnamed"), h("div", { class: "hint" }, [p.name && p.email, p.last_seen_at ? (online(p) ? "on now" : ago(p.last_seen_at)) : p.created_at && `joined ${ago(p.created_at)}`].filter(Boolean).join(" · "))),
            p.plan && h("span", { class: "tag" }, p.plan),
            contact ? h("button", { type: "button", class: "quiet", onclick: () => app.edit("contacts", contact) }, "Open")
              : p.email && h("button", { type: "button", class: "quiet", "aria-label": `Add ${p.name || p.email} to contacts`, onclick: () => add([p]) }, "Add"));
        }))),
      events.length > 0 && h("div", {}, h("h3", {}, "Latest"), h("ul", { class: "list events" }, events.slice(0, 20).map((e) =>
        h("li", {}, e.type && h("span", { class: "tag" }, e.type), h("div", { class: "li-main" }, e.text), h("span", { class: "hint" }, e.at ? ago(e.at) : "")))))));
}

export function liveView(app) {
  if (!state) {
    if (!problem) reload(app);
    return [header("Live"), empty(problem || "Loading.")];
  }
  const items = state.items.filter(isSource).sort((a, b) => (b.kind === "app") - (a.kind === "app") || a.id - b.id);
  shared = app;
  queueMicrotask(() => syncDue(app));
  return [
    header("Live", items.length > 0 && h("button", { type: "button", class: "quiet", onclick: () => syncDue(app, true) }, "Refresh"),
      h("button", { type: "button", onclick: () => appDialog(app) }, "Connect your app")),
    items.length ? items.map((item) => liveCard(app, item))
      : h("section", { class: "panel welcome" }, h("h2", {}, "See who is using your app"),
          h("p", {}, "Connect your app to watch users, sign-ups and revenue here, or add a service such as Stripe or PostHog."),
          h("div", { class: "actions" }, h("button", { type: "button", onclick: () => appDialog(app) }, "Connect your app"), h("a", { class: "button quiet", href: "#integrations" }, "All integrations"))),
  ];
}
setInterval(() => { if (location.hash === "#live" && !document.hidden && shared) syncDue(shared); }, 15_000);

// ---- Integrations

async function copy(text, button) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Press Ctrl+C";
  }
  setTimeout(() => { button.textContent = label; }, 1600);
}
const open = (...content) => {
  $("dialog").replaceChildren(h("div", { class: "sheet" }, content));
  $("dialog").showModal();
};
const close = () => $("dialog").close();
const cancel = (label = "Cancel") => h("button", { type: "button", class: "quiet", onclick: close }, label);

function input(f) {
  const common = { id: `c-${f.name}`, name: f.name, required: !f.optional };
  const control = f.options ? h("select", common, f.options.map((o) => h("option", { value: o }, o.toUpperCase())))
    : h("input", { ...common, type: f.secret ? "password" : "text", autocomplete: f.secret ? "new-password" : "off", spellcheck: "false", placeholder: f.placeholder });
  return h("label", { for: `c-${f.name}` }, f.label + (f.optional ? " (optional)" : ""), control, f.help && h("span", { class: "hint" }, f.help));
}
const eventBoxes = (chosen) => h("fieldset", {}, h("legend", {}, "Send when"), Object.entries(eventTypes).map(([id, label]) =>
  h("label", { class: "check" }, h("input", { type: "checkbox", name: "events", value: id, checked: chosen.includes(id) }), label)));

/** The form for a new connection (no `item`) or for the name, business and events of an existing one. */
function connectForm(app, kind, item) {
  const def = define(kind);
  const error = h("p", { class: "bad", role: "alert" });
  const save = h("button", {}, item ? "Save" : "Connect");
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const body = { kind, name: form.get("connection"), business_id: Number(form.get("business")) || null, events: form.getAll("events"), fields: Object.fromEntries(def.fields.map((f) => [f.name, form.get(f.name) ?? ""])) };
    if (item) delete body.fields;
    save.disabled = true;
    save.textContent = item ? "Saving" : "Checking";
    error.textContent = "";
    try {
      const saved = await api(item ? "PUT" : "POST", `/api/integrations${item ? `/${item.id}` : ""}`, body);
      if (saved.metrics) live.set(saved.id, { ...saved, at: Date.now() });
      close();
      query = "";
      if (!item && Object.hasOwn(sources, kind)) location.hash = "live";
      await reload(app);
    } catch (e) {
      error.textContent = e.message;
      save.disabled = false;
      save.textContent = item ? "Save" : "Connect";
    }
  };
  return h("form", { onsubmit: submit },
    !item && def.fields.map(input),
    Object.hasOwn(destinations, kind) && [eventBoxes(item?.events ?? ["contact.created", "deal.stage_changed", "deal.won"]),
      h("p", { class: "hint" }, def.data ? "Sends the whole record, including names, emails and notes, to this service." : "Sends one line of text with names and amounts to this service.")],
    h("label", { for: "c-connection" }, "Name", h("input", { id: "c-connection", name: "connection", value: item?.name ?? def.name, maxlength: 80, required: true, autocomplete: "off" })),
    Object.hasOwn(sources, kind) && app.data.businesses.length > 0 && h("label", { for: "c-business" }, "Business",
      h("select", { id: "c-business", name: "business" }, h("option", { value: "" }, "None"), app.data.businesses.map((b) => h("option", { value: b.id, selected: b.id === item?.business_id }, b.name)))),
    error,
    h("div", { class: "actions" }, h("span", { class: "spacer" }), cancel(), save));
}

function serviceDialog(app, kind, item) {
  const def = define(kind);
  open(h("div", { class: "live-head" }, avatar(def.name), h("div", { class: "li-main" }, h("h2", {}, item ? item.name : def.name), h("div", { class: "hint" }, def.gives ?? "Receives events from Founder OS"))), connectForm(app, kind, item));
}

function appDialog(app) {
  const prompt = h("pre", { class: "prompt", tabindex: 0, "aria-label": "Prompt" }, connectPrompt(tool));
  const tabs = h("div", { class: "segments", role: "group", "aria-label": "Your coding tool" }, Object.keys(promptTools).map((name) =>
    h("button", { type: "button", "aria-pressed": String(name === tool), onclick: (e) => {
      tool = name;
      for (const b of tabs.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
      prompt.textContent = connectPrompt(tool);
    } }, name)));
  open(
    h("h2", {}, "Connect your app"),
    h("ol", { class: "steps" },
      h("li", {}, h("strong", {}, "Paste this prompt into your coding tool, opened in your app"), tabs, prompt,
        h("button", { type: "button", onclick: (e) => copy(connectPrompt(tool), e.currentTarget) }, "Copy prompt")),
      h("li", {}, h("strong", {}, "Add the key to your hosting and deploy"), h("p", { class: "hint" }, "The prompt creates a key named FOUNDER_OS_KEY and tells you where it saved it. Add the same key to your hosting provider's environment variables. An app running on this computer needs no deployment.")),
      h("li", {}, h("strong", {}, "Enter the address and key"), connectForm(app, "app"))));
  $("dialog").scrollTop = 0;
}

function keyDialog(app) {
  const address = `${location.origin}/api/in`;
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const error = h("p", { class: "bad", role: "alert" });
  const submit = async (event) => {
    event.preventDefault();
    try {
      const { key } = await api("POST", "/api/integrations/key", { name: new FormData(event.target).get("connection") });
      open(h("h2", {}, "Copy your key now"), h("p", {}, "It is shown once. Anyone who has it can add records to your CRM, but cannot read anything."),
        h("pre", { class: "prompt short", tabindex: 0, "aria-label": "Key" }, key), h("button", { type: "button", onclick: (e) => copy(key, e.currentTarget) }, "Copy key"),
        h("h3", {}, "How to use it"), h("pre", { class: "prompt short", tabindex: 0, "aria-label": "Example request" }, example(address)),
        h("div", { class: "actions" }, h("span", { class: "spacer" }), cancel("Done")));
      await reload(app);
    } catch (e) {
      error.textContent = e.message;
    }
  };
  open(h("h2", {}, "New incoming key"),
    h("p", { class: "hint" }, local ? "This copy runs on your computer, so only tools on this computer can reach it. Zapier and Make need the Cloudflare version." : "Lets Zapier, Make or your own code add records."),
    h("form", { onsubmit: submit }, h("label", { for: "c-connection" }, "Name", h("input", { id: "c-connection", name: "connection", placeholder: "Zapier", required: true, maxlength: 80, autocomplete: "off" })), error,
      h("div", { class: "actions" }, h("span", { class: "spacer" }), cancel(), h("button", {}, "Create key"))));
}
const example = (address) => `POST ${address}
Authorization: Bearer <your key>
Content-Type: application/json

{ "type": "contact", "name": "Ada Example", "email": "ada@example.com", "company": "Example Ltd" }

type: contact, company, deal, activity, task, idea or lead`;

function connection(app, item) {
  const note = h("div", { class: "hint", role: "status" });
  const inbound = item.kind === "inbound";
  const act = (work, done) => async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await work();
      note.textContent = done;
    } catch (e) {
      note.textContent = e.message;
      note.classList.add("bad");
    }
    button.disabled = false;
  };
  const what = inbound ? "Adds records to your CRM" : isSource(item) ? sources[item.kind].name : `${destinations[item.kind].name}: ${item.events.map((e) => eventTypes[e].toLowerCase()).join(", ")}`;
  const result = item.last_error ? h("span", { class: "status bad" }, h("i", {}), item.last_error) : item.last_at ? h("span", { class: "status good" }, h("i", {}), `${inbound ? "Used" : "Worked"} ${ago(item.last_at)}`) : h("span", { class: "status" }, h("i", {}), "Not used yet");
  return h("li", {}, avatar(item.name), h("div", { class: "li-main" }, h("div", { class: "who" }, item.name), h("div", { class: "hint" }, what), result, note),
    Object.hasOwn(destinations, item.kind) && h("button", { type: "button", class: "quiet", onclick: act(() => api("POST", `/api/integrations/${item.id}/test`), item.kind === "zapier" ? "Sent. Zapier accepts any address, so check that your Zap received it." : "Test sent.") }, "Send test"),
    !inbound && h("button", { type: "button", class: "quiet", onclick: () => serviceDialog(app, item.kind, item) }, "Edit"),
    h("button", { type: "button", class: "quiet bad", onclick: async () => {
      if (!confirm(`Remove ${item.name}? Its stored key and history are deleted. ${inbound ? "Tools using this key stop working." : ""}`)) return;
      try {
        await api("DELETE", `/api/integrations/${item.id}`);
        live.delete(item.id);
        await reload(app);
      } catch (e) {
        note.textContent = e.message;
      }
    } }, "Remove"));
}

export function integrationsView(app) {
  if (!state) {
    if (!problem) reload(app);
    return [header("Integrations"), empty(problem || "Loading.")];
  }
  const catalogue = Object.entries({ ...sources, ...destinations }).filter(([kind]) => kind !== "app");
  const shelves = h("div", {});
  const draw = () => {
    const found = catalogue.filter(([, d]) => `${d.name} ${d.category} ${d.gives ?? ""}`.toLowerCase().includes(query.toLowerCase()));
    shelves.replaceChildren(...[...new Set(found.map(([, d]) => d.category))].map((category) => h("section", { class: "shelf" }, h("h2", {}, category),
      h("div", { class: "tiles" }, found.filter(([, d]) => d.category === category).map(([kind, d]) =>
        h("button", { type: "button", class: "tile", onclick: () => serviceDialog(app, kind) }, avatar(d.name), h("span", { class: "li-main" }, h("span", { class: "who" }, d.name), h("span", { class: "hint" }, d.gives ?? (d.data ? "Starts a workflow with the record" : "Sends you a message")))))))),
      ...(found.length ? [] : [empty("Nothing by that name. Zapier, Make and n8n connect thousands of other apps.")]));
  };
  draw();
  return [
    header("Integrations", h("input", { type: "search", placeholder: "Search", "aria-label": "Search integrations", value: query, oninput: (e) => { query = e.target.value; draw(); } }),
      h("button", { type: "button", class: "quiet", onclick: () => keyDialog(app) }, "New incoming key"),
      h("button", { type: "button", onclick: () => appDialog(app) }, "Connect your app")),
    !state.ready && h("p", { class: "bad" }, "Keys cannot be stored yet: set the SECRETS_KEY secret first. See docs/integrations.md."),
    state.items.length > 0 && panel("Connected", h("ul", { class: "list connections" }, state.items.map((item) => connection(app, item)))),
    shelves,
  ];
}
