/* The frame around every page: addresses, the sidebar, the list and what is open beside it, Today, search and settings. */

import { appsView, hasApp, integrationsView, onNow, startConnections } from "/connect.js";
import { connectPrompt } from "/integrations.js";
import { fullDay, mrr } from "/metrics.js";
import { board, dueGroups, emptyPage, everywhere, line, listNote, moneyPage, openDeals, openNew, recordPage, recordRows, titleOf } from "/records.js";
import { entities } from "/schema.js";
import { $, api, app, button, choice, copy, groupList, h, icon, iconButton, linkButton, menu, money, pageBar, row, say, section, word } from "/ui.js";

/** The sidebar: name, icon and pages. More than one page become tabs above the list. The last two sit at the bottom. */
const areas = [
  ["Today", "today", ["today"]],
  ["Apps", "apps", ["apps"]],
  ["Deals", "deal", ["deals", "activities", "leads"]],
  ["Companies", "people", ["companies", "contacts"]],
  ["Money", "money", ["transactions", "subscriptions", "goals"]],
  ["Plan", "milestone", ["tasks", "milestones", "ideas"]],
  ["Notes and reviews", "note", ["decisions", "reviews"]],
  ["Integrations", "plug", ["integrations"]],
  ["Settings", "settings", ["settings", "businesses"]],
];

/** What each page shows: `rows` fill the list, `page` is what is open beside it, `empty` stands there when the list has nothing. */
const views = {
  today: {
    title: "Today",
    note: () => fullDay(app.today, app.today),
    tools: () => menu("Add", [
      ["Follow-up", () => openNew("activities", { status: "planned", kind: "follow-up" })], ["Task", () => openNew("tasks")], ["Deal", () => openNew("deals")],
      ["Contact", () => openNew("contacts")], ["Milestone", () => openNew("milestones")]]),
    rows() {
      const groups = dueGroups();
      return groups.length ? groupList(groups) : h("p", { class: "none" }, "Nothing is due.");
    },
    page(key, mode) {
      const [name, id] = key.split("-");
      return Object.hasOwn(entities, name) ? recordPage(name, id, mode) : firstDay();
    },
    empty: firstDay,
  },
  apps: { title: "Apps", ...appsView },
  integrations: { title: "Integrations", ...integrationsView },
  settings: {
    title: "General",
    rows: () => h("ul", {}, [
      ["appearance", "image", "Appearance", "Theme and background picture"],
      ["data", "save", "Backup and export", "Download or restore everything"],
    ].map(([key, mark, title, sub]) => h("li", {}, row({ href: `#settings/${key}`, mark: icon(mark), title, sub })))),
    page: (key) => (key === "data" ? backup() : appearance()),
  },
  board: { title: "Deals", tools: () => [linkButton("List", "#deals", "menu"), add("deals")] },
};
const add = (name) => iconButton("plus", `New ${entities[name].one}`, () => openNew(name));
const viewOf = (page) => views[page] ?? {
  title: entities[page].title,
  note: () => listNote(page),
  tools: () => add(page),
  search: app.data[page].length > 7 && `Search ${entities[page].title.toLowerCase()}`,
  rows: () => recordRows(page),
  page: (key, mode) => (key === "overview" ? moneyPage() : recordPage(page, key, mode)),
  empty: () => emptyPage(page),
};
const areaOf = (page) => areas.find(([, , pages]) => pages.includes(page === "board" ? "deals" : page));

// ---- Today without anything due

function firstDay() {
  const steps = [
    !hasApp() && ["Connect your app", "Copy the prompt into Claude Code or Codex, opened in your app. It makes a key. Paste the key here and your users show up.",
      button("Copy prompt", (e) => copy(connectPrompt("Claude Code", true), e.currentTarget), { look: "main" }), linkButton("Paste key", "#integrations/app")],
    !app.data.deals.length && ["Add the deals you are talking about", "Company, amount and next step. The next step shows up in Today on its day.", button("Add deal", () => openNew("deals"))],
    !app.data.transactions.length && ["Add what you earned and spent", "Revenue and expenses for each business make the profit and loss.",
      button("Add revenue", () => openNew("transactions", { kind: "revenue" })), button("Add expense", () => openNew("transactions", { kind: "expense" }))],
  ].filter(Boolean);
  return [pageBar([steps.length ? "Set up" : "Today"]), h("div", { class: "body" }, h("div", {},
    h("h1", {}, steps.length ? "Fill Founder OS" : "Nothing is due"),
    steps.length ? h("ol", { class: "steps" }, steps.map(([title, text, ...actions]) => h("li", {}, h("h2", {}, title), h("p", {}, text), h("div", { class: "acts" }, actions))))
      : [h("p", { class: "why" }, "Tasks, next steps and dates show up here when they come near."), h("div", { class: "acts" }, button("New task", () => openNew("tasks"), { icon: "plus" }))]))];
}

// ---- Settings

const PICTURE = "wallpaper";
const JPEG_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const picture = () => (JPEG_URL.test(localStorage.getItem(PICTURE)) ? localStorage.getItem(PICTURE) : null);
function applyAppearance() {
  const root = document.documentElement;
  root.toggleAttribute("data-picture", Boolean(picture()));
  root.style.setProperty("--picture", picture() ? `url("${picture()}")` : "none");
  root.dataset.theme = localStorage.getItem("theme") ?? "system";
}
/** The picture is made smaller in the browser and kept in this browser's storage only, not in the database or exports. */
async function choosePicture(event) {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
    if (file.size > 30e6) throw new Error("That image is over 30 MB.");
    const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Could not read that image."); });
    if (!shrink(bitmap)) throw new Error("Browser storage is full. Try a smaller image.");
    applyAppearance();
    render();
    say("Background saved on this device.");
  } catch (e) {
    say(e.message, { bad: true });
  }
}
/** Stores the largest copy that fits. Returns whether one did. */
function shrink(bitmap) {
  return [[2400, 0.85], [1600, 0.75], [1000, 0.7]].some(([longest, quality]) => {
    const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
    const canvas = h("canvas", { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff"; // a JPEG has no transparency
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    try {
      localStorage.setItem(PICTURE, canvas.toDataURL("image/jpeg", quality));
      return true;
    } catch {
      return false;
    }
  });
}
function appearance() {
  const picker = h("input", { type: "file", id: "bg-file", accept: "image/*", hidden: true, "aria-label": "Background picture", onchange: choosePicture });
  const setTheme = (theme) => {
    if (theme === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", theme);
    applyAppearance();
  };
  const reset = () => {
    localStorage.removeItem(PICTURE);
    applyAppearance();
    render();
    say("Background reset.");
  };
  return [pageBar(["Settings", "Appearance"]), h("div", { class: "body" }, h("div", {}, h("h1", { tabindex: -1 }, "Appearance"),
    section("Theme", choice("Theme", [["system", "Same as this device"], ["light", "Light"], ["dark", "Dark"]], localStorage.getItem("theme") ?? "system", setTheme)),
    section("Background picture", h("p", {}, "Shown behind the sidebar. It stays in this browser."), picker,
      h("div", { class: "acts" }, button(picture() ? "Choose another picture" : "Choose a picture", () => picker.click(), { icon: "image" }), picture() && button("Remove", reset)))))];
}

function backup() {
  const restore = async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file || !confirm("Replace ALL current data with this file? A backup copy is saved first.")) return;
    try {
      await api("POST", "/api/import", JSON.parse(await file.text()));
      app.filter = 0;
      await app.refresh();
      say("Restored.");
    } catch (e) {
      say(e instanceof SyntaxError ? "That is not a JSON file exported from Founder OS." : e.message, { bad: true });
    }
  };
  const picker = h("input", { type: "file", accept: "application/json,.json", hidden: true, "aria-label": "Restore from JSON", onchange: restore });
  return [pageBar(["Settings", "Backup and export"]), h("div", { class: "body" }, h("div", {}, h("h1", { tabindex: -1 }, "Backup and export"),
    section("Export", h("p", {}, "All your records in one JSON file. Every list also has its own CSV export."), h("div", { class: "acts" }, h("a", { class: "b", href: "/api/export.json" }, icon("in"), "Download JSON"))),
    section("Restore", h("p", {}, "Replaces everything with a JSON file from this app. A backup copy is saved first."), picker, h("div", { class: "acts" }, button("Choose a file", () => picker.click())))))];
}

// ---- Drawing

/** The page and the key of what is open: #deals/12, or #deals/12/edit. */
function route() {
  const [page, key = "", mode = ""] = location.hash.slice(1).split("/");
  return areaOf(page) ? { page, key, mode } : { page: "today", key: "", mode: "" };
}

/** Someone is filling something in here, so a redraw that nobody asked for has to wait. */
const inUse = (el) => (el.contains(document.activeElement) && document.activeElement.matches("input, select, textarea"))
  || [...el.querySelectorAll("textarea, input:not([type=radio], [type=checkbox], [type=file])")].some((f) => f.value !== f.defaultValue);

/** Replaces what a pane shows, but only when it is different: focus, scrolling and half-written text stay as they are. */
function put(el, children) {
  const next = el.cloneNode(false);
  next.append(...[children].flat(Infinity).filter(Boolean));
  if (next.isEqualNode(el)) return;
  const controls = () => [...el.querySelectorAll("a, button, input, select, textarea")];
  const focused = document.activeElement;
  const at = controls().indexOf(focused);
  el.replaceChildren(...next.childNodes);
  if (at >= 0) (controls().find((c) => c.href && c.href === focused.href) ?? controls()[at])?.focus({ preventScroll: true });
}

const filterBy = (id) => {
  app.filter = app.filter === id ? 0 : id;
  $("nav").hidePopover();
  render();
};
const areaLinks = (chosen, counts = {}) => chosen.map(([name, mark, pages]) =>
  h("a", { href: `#${pages[0]}`, "aria-current": areaOf(app.page)[0] === name && "page" }, icon(mark), h("span", {}, name), counts[name]));
function sidebar() {
  const groups = dueGroups();
  const [late, today] = ["Late", "Today"].map((name) => groups.find((g) => g.name === name)?.items.length);
  return [
    h("p", { class: "brand" }, "Founder OS"),
    h("button", { type: "button", class: "find", onclick: openSearch }, icon("search"), h("span", {}, "Search"), h("small", {}, /Mac|iPhone|iPad/.test(navigator.platform) ? "\u2318K" : "Ctrl K")),
    areaLinks(areas.slice(0, -2), {
      Today: late ? h("small", { class: "late" }, `${late} late`) : today && h("small", {}, `${today} today`),
      Apps: onNow() > 0 && h("small", {}, `${onNow()} on now`),
      Deals: openDeals().openCount > 0 && h("small", {}, String(openDeals().openCount)),
    }),
    app.data.businesses.length > 0 && h("h2", {}, "Businesses"),
    app.data.businesses.map((b) => {
      const value = mrr(app.data.subscriptions, app.today, b.id);
      return h("button", { type: "button", "data-business": b.id, title: b.name, "aria-pressed": String(app.filter === b.id), onclick: () => filterBy(b.id) },
        h("i", { class: "mark" }, [...b.name][0].toUpperCase()), h("span", {}, b.name), value > 0 && h("small", {}, money(value)));
    }),
    h("div", {}, areaLinks(areas.slice(-2))),
  ];
}

/** The bar above a list. The board has the same one. */
function head(view) {
  const [name, , pages] = areaOf(app.page);
  const search = view.search && h("label", { class: "find" }, icon("search"), h("input", { type: "search", "aria-label": view.search, placeholder: view.search, value: app.query, autocomplete: "off", oninput: (e) => {
    app.query = e.target.value;
    put($("rows"), view.rows());
    mark();
  } }));
  const inBar = search && pages.length === 1;
  return [
    h("div", { class: "bar" }, iconButton("menu", "Menu", null, { class: "b icon menu", popovertarget: "nav" }),
      h("h2", { id: "title", class: inBar && "sr" }, name), inBar ? search : h("p", {}, view.note?.()), view.tools?.()),
    pages.length > 1 && h("nav", { class: "tabs", "aria-label": name }, pages.map((p) => h("a", { href: `#${p}`, "aria-current": viewOf(p).title === view.title && "page" }, viewOf(p).title)),
      app.page === "deals" && linkButton("Board", "#board", "board")),
    app.filter > 0 && !["settings", "integrations", ...everywhere].includes(app.page) && h("button", { type: "button", class: "only", "aria-label": "Show all businesses", onclick: () => filterBy(app.filter) },
      `Only ${app.data.businesses.find((b) => b.id === app.filter)?.name}`, icon("close")),
    !inBar && search,
  ];
}

let shown = {}; // what stands beside the list: { hash, page, key, mode }
const mark = () => {
  for (const a of $("rows").querySelectorAll("a.row")) {
    if (a.hash === `#${shown.page}/${shown.key}`) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
  }
};

/** Draws everything. A `quiet` redraw comes from fresh figures and leaves alone what someone is filling in. */
function render(quiet) {
  if (!app.data) return;
  const now = new Date();
  app.today = new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const { page, key, mode } = route();
  const another = page !== app.page;
  if (another) app.query = "";
  app.page = page;
  if (!app.data.businesses.some((b) => b.id === app.filter)) app.filter = 0;
  const view = viewOf(page);
  app.title = view.title;
  document.title = `${view.title}, Founder OS`;
  document.body.dataset.page = page;
  document.body.dataset.open = key || page === "board" ? "page" : "list";
  put($("nav"), sidebar());
  put($("tabs"), areaLinks(["Today", "Apps", "Deals", "Money", "Plan"].map((name) => areas.find(([n]) => n === name))));

  const list = h("div", {}, view.rows?.());
  const first = list.querySelector("a.row")?.hash.split("/")[1];
  if (page === "board") {
    $("head").replaceChildren();
    $("rows").replaceChildren();
  } else {
    if (!(quiet && inUse($("head")))) put($("head"), head(view));
    for (const a of $("rows").querySelectorAll("[aria-current]")) a.removeAttribute("aria-current");
    // A phone shows one pane at a time, so what helps with an empty list stands in the list itself.
    put($("rows"), [...list.childNodes, !first && !app.query && app.phone.matches && view.empty?.().slice(1)]);
    if (another) $("list").scrollTop = 0;
  }

  // Without a key the first line is open, except on a phone, where the list has the screen to itself.
  // Searching the list does not change what is open.
  const { hash } = location;
  const open = { hash, page, mode, key: key || (app.phone.matches ? "" : app.query && hash === shown.hash ? shown.key : first) || "" };
  const same = page === shown.page && open.key === shown.key && mode === shown.mode;
  shown = open;
  mark();
  if (quiet && same && inUse($("page"))) return;
  // Another record starts at its title. Otherwise a second Enter would press the button that stands where the last one was.
  if (!same && $("page").contains(document.activeElement)) document.activeElement.blur();
  put($("page"), page === "board" ? [head(view), board()] : open.key ? view.page(open.key, mode) : app.phone.matches ? [] : view.empty?.());
  if (same) return;
  $("page").scrollTop = 0;
  const form = (mode === "edit" || open.key.endsWith("new")) && $("page").querySelector("form");
  if (form) form.elements[0].focus();
  else if (document.activeElement === document.body || !document.activeElement.checkVisibility()) $("page").querySelector("h1")?.focus({ preventScroll: true });
}

Object.assign(app, {
  query: "", // what is typed in the search field above the list
  phone: matchMedia("(max-width: 47.5rem)"),
  render,
  async load() {
    const { demo, data } = await api("GET", "/api/state");
    app.data = data;
    $("demo").hidden = !demo;
    $("list").removeAttribute("aria-busy");
  },
  async refresh() {
    await app.load();
    render();
  },
  go(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  },
});

// ---- Search: opens at once, because it is mostly reached with Ctrl or Cmd + K

const searchable = ["companies", "contacts", "deals", "leads", "tasks", "milestones", "activities", "decisions", "ideas", "goals", "subscriptions", "businesses"];
function openSearch() {
  let pick = 0;
  let found = [];
  const results = h("ul", { id: "spot-list", role: "listbox", "aria-label": "Results" });
  const draw = () => {
    const text = field.value.trim().toLowerCase();
    found = text ? searchable.flatMap((name) => app.data[name].filter((r) => `${titleOf(name, r)} ${r.email ?? ""}`.toLowerCase().includes(text)).map((r) => [name, r])).slice(0, 12) : [];
    pick = Math.max(0, Math.min(pick, found.length - 1));
    results.replaceChildren(...found.map(([name, r], i) => h("li", { id: `spot-${i}`, role: "option", "aria-selected": String(i === pick) },
      line(name, r, { href: `#${name}/${r.id}`, side: [word(entities[name].one)], tabindex: -1 }))));
    if (text && !found.length) results.append(h("li", { class: "none" }, "Nothing found."));
    field.setAttribute("aria-activedescendant", found.length ? `spot-${pick}` : "");
    results.children[pick]?.scrollIntoView({ block: "nearest" });
  };
  const keys = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && found.length) {
      e.preventDefault();
      pick = (pick + step + found.length) % found.length;
      draw();
    } else if (e.key === "Enter" && found.length) {
      e.preventDefault();
      results.children[pick].querySelector("a").click();
    } else if (e.key === "Escape") {
      e.preventDefault(); // a search field would only empty itself
      $("spot").close();
    }
  };
  const field = h("input", { id: "spot-q", type: "search", role: "combobox", "aria-expanded": "true", "aria-controls": "spot-list", "aria-label": "Search everything", placeholder: "Name, deal, task or email", autocomplete: "off",
    oninput: () => { pick = 0; draw(); }, onkeydown: keys });
  $("nav").hidePopover();
  $("spot").replaceChildren(h("label", {}, icon("search"), field), results);
  $("spot").showModal();
}

// ---- Wiring

$("spot").addEventListener("click", (e) => { if (e.target === $("spot") || e.target.closest("a")) $("spot").close(); });
$("dialog").addEventListener("close", () => { if (!$("dialog").open) $("dialog").replaceChildren(); });
$("rows").addEventListener("keydown", (e) => {
  const rows = [...$("rows").querySelectorAll("a.row")];
  const at = rows.indexOf(document.activeElement);
  const next = at >= 0 && rows[at + { ArrowDown: 1, ArrowUp: -1 }[e.key]];
  if (!next) return;
  e.preventDefault();
  next.focus();
  if (!app.phone.matches) location.replace(next.hash);
});
addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
  e.preventDefault();
  if (app.data && !document.querySelector("dialog[open]")) openSearch();
});
addEventListener("hashchange", () => {
  $("nav").hidePopover();
  render();
});
app.phone.addEventListener("change", () => {
  $("nav").hidePopover();
  render();
});
// Back at the window after a while: other tools may have added records, and it may be another day.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && app.data) app.load().then(() => render(true), (e) => say(e.message, { bad: true }));
});

applyAppearance();
function start() {
  app.refresh().then(startConnections, (e) => {
    $("list").removeAttribute("aria-busy");
    document.body.dataset.open = "page";
    $("page").replaceChildren(h("div", { class: "body" }, h("div", {}, h("h1", {}, "Founder OS could not start"), h("p", { class: "why" }, e.message), h("div", { class: "acts" }, button("Try again", start, { look: "main" })))));
  });
}
start();
