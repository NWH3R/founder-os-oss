/* Building blocks shared by every page. */

export const $ = (id) => document.getElementById(id);

/** What the pages share. app.js fills it: the records, today's date, the page and key from the address, and the business chosen in the sidebar (0 = all). */
export const app = { data: null, today: "", page: "", key: "", title: "", filter: 0 };

/** DOM builder. Text is always inserted as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = tag === "svg" || tag === "path" ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === false || v === undefined || v === null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ""));
  return el;
}

/** One icon set: 20 unit grid, one stroke width, round ends. */
const paths = {
  today: "M4 5h12v11H4zM4 8.6h12M7 3v3.2M13 3v3.2",
  apps: "M2.5 11h3.2l2.3-5.5 3.4 9 2.3-4.5h3.8",
  deal: "M3 10.6 10.6 3H17v6.4L9.4 17zM13.6 6.4h.01",
  people: "M7.5 9.5a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2M2.8 16.2v-1a3 3 0 0 1 3-3h3.4a3 3 0 0 1 3 3v1M13.4 9.6a2.2 2.2 0 1 0-.6-4.2M14.6 12.3a2.7 2.7 0 0 1 2.6 2.7v1.2",
  person: "M10 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6M4.5 16.5v-1a3 3 0 0 1 3-3h5a3 3 0 0 1 3 3v1",
  company: "M4.5 17V3.5h8V17M12.5 8.5H16V17M2.5 17h15M7 7h3M7 10h3M7 13h3",
  money: "M10 17.2a7.2 7.2 0 1 0 0-14.4 7.2 7.2 0 0 0 0 14.4M12.7 7.4a3.6 3.6 0 1 0 0 5.2M6.2 9.2h4.6M6.2 10.9h4.6",
  in: "M10 4v11M5.5 10.5 10 15l4.5-4.5",
  out: "M10 16V5M5.5 9.5 10 5l4.5 4.5",
  repeat: "M4.5 9V8A2.5 2.5 0 0 1 7 5.5h8.5M13 3l2.5 2.5L13 8M15.5 11v1a2.5 2.5 0 0 1-2.5 2.5H4.5M7 12l-2.5 2.5L7 17",
  goal: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14M10 13.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4",
  milestone: "M5 17.2V3.4h10l-2.2 3.4L15 10.2H5",
  task: "M4 4h12v12H4z",
  done: "M4 4h12v12H4zM7 10.2l2.2 2.2 4-4.4",
  idea: "M7.5 13.3a4.8 4.8 0 1 1 5 0V15h-5zM8.2 17.2h3.6",
  decision: "M10 17.2V11M10 11 5 6V3M10 11l5-5V3",
  review: "M5 3h10v14H5zM8 7h4M8 10h4M8 13h2",
  note: "M4 4h12v8.5L12.5 16H4zM12.5 16v-3.5H16",
  call: "M4.6 3.3h2.7l1.5 3.9-1.9 1.5a9.5 9.5 0 0 0 4.4 4.4l1.5-1.9 3.9 1.5v2.7a1.5 1.5 0 0 1-1.6 1.5A12.3 12.3 0 0 1 3.1 4.9a1.5 1.5 0 0 1 1.5-1.6",
  email: "M3 5h14v10.5H3zM3.4 5.6 10 11l6.6-5.4",
  clock: "M10 17.2a7.2 7.2 0 1 0 0-14.4 7.2 7.2 0 0 0 0 14.4M10 6v4.2l2.8 1.8",
  bolt: "M11 2.8 4.5 11.5H10L9 17.2l6.5-8.7H10z",
  plug: "M7 3v4M13 3v4M5 7h10v3.2a5 5 0 0 1-10 0zM10 15.2V18",
  settings: "M3 6h7.6M15 6h2M3 14h2M9.4 14H17M12.8 8.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4M7.2 16.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4",
  image: "M3 4h14v12H3zM3 13l4-4 4 4 2.5-2.5L17 14M13 7.5h.01",
  save: "M10 3.5v9M6 9l4 4 4-4M4 16.5h12",
  board: "M3 4h14v12H3zM7.7 4v12M12.3 4v12",
  search: "M9 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11M13 13l4 4",
  plus: "M10 4v12M4 10h12",
  check: "M4 10.5l4 4 8-9",
  close: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  edit: "M4 16l.8-3.6L13.2 4 16 6.8l-8.4 8.4zM11.5 5.7l2.8 2.8",
  back: "M12 4.5 6.5 10l5.5 5.5",
  menu: "M3.5 6h13M3.5 10h13M3.5 14h13",
  grip: "M7.5 5h.01M12.5 5h.01M7.5 10h.01M12.5 10h.01M7.5 15h.01M12.5 15h.01",
};
export const icon = (name) => h("svg", { class: "ic", viewBox: "0 0 20 20", "aria-hidden": "true" }, h("path", { d: paths[name] }));
/** The green mark of someone who is using an app now. Words beside it say the same. */
export const dot = () => h("i", { class: "dot" });

// ---- Words and amounts

const spelled = { todo: "To do", ok: "OK", mrr: "MRR" };
export const word = (text) => spelled[text] ?? text[0].toUpperCase() + text.slice(1);
export const join = (...parts) => parts.filter(Boolean).join(", ");
export const plural = (n, noun, many = `${noun}s`) => `${n.toLocaleString("en-IE")} ${n === 1 ? noun : many}`;
/** Cents as money, without ".00". Also for currencies that have no cents. */
export function money(value, currency = "EUR") {
  const f = new Intl.NumberFormat("en-IE", { style: "currency", currency, trailingZeroDisplay: "stripIfInteger" });
  return f.format((value ?? 0) / 10 ** f.resolvedOptions().maximumFractionDigits).replace("-", "\u2212");
}
/** Monthly and one-off amounts side by side. They are never added together. */
export const sums = ({ monthly, oneOff }) => join(monthly && `${money(monthly)} a month`, oneOff && `${money(oneOff)} once`);
export function ago(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 0) return new Date(iso).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${plural(Math.floor(minutes / 60), "hour")} ago`;
  return `${plural(Math.floor(minutes / 1440), "day")} ago`;
}

export async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).catch(() => {
    throw new Error("Founder OS does not answer. Check that it is running, then try again.");
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  return json;
}

// ---- Controls

/** `look`: "main" for the one thing to do here, "late" for something that takes away. */
export const button = (label, onclick, { icon: name, look, ...rest } = {}) =>
  h("button", { type: "button", class: look ? `b ${look}` : "b", onclick, ...rest }, name && icon(name), label);
export const linkButton = (label, href, name, look) => h("a", { class: look ? `b ${look}` : "b", href }, name && icon(name), label);
/** Only an icon. The label is read out, and shown on hover. */
export const iconButton = (name, label, onclick, rest) => h("button", { type: "button", class: "b icon", "aria-label": label, title: label, onclick, ...rest }, icon(name));
/** A few values, one of them chosen. */
export function choice(label, options, current, pick) {
  const box = h("div", { class: "choice", role: "group", "aria-label": label }, options.map(([value, text]) =>
    h("button", { type: "button", "aria-pressed": String(value === current), onclick: (e) => {
      if (e.currentTarget.getAttribute("aria-pressed") === "true") return;
      for (const b of box.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
      pick(value);
    } }, text)));
  return box;
}
/** A plus button that opens a short list of things to add. */
export function menu(label, items) {
  const opener = iconButton("plus", label, null, { popovertarget: "add" });
  const box = h("div", { id: "add", popover: "auto" }, items.map(([text, run]) => h("button", { type: "button", onclick: () => { box.hidePopover(); run(); } }, text)));
  box.addEventListener("beforetoggle", () => {
    const at = opener.getBoundingClientRect();
    box.style.top = `${at.bottom + 4}px`;
    box.style.left = `${Math.max(8, at.right - 200)}px`;
  });
  return [opener, box];
}

// ---- Parts of a page

/** One line of a list: a mark, the name, a second line, and one or two short values at the right. */
export const row = ({ href, mark, title, sub, side = [], late, subLate, ...rest }) => h("a", { class: "row", href, ...rest }, mark || h("i"),
  h("span", {}, h("strong", {}, title), sub && h("span", { class: subLate && "late" }, sub)),
  h("span", { class: "side" }, side.map((text, i) => h("span", { class: late && i === side.length - 1 && "late" }, text))));
/** Lines under short headings with a count. Empty groups are left out. */
export const groupList = (groups) => groups.filter((g) => g.items.length).map((g) => [
  g.name && h("h3", { class: g.late && "late" }, g.name, h("span", {}, g.sum ?? String(g.items.length))),
  h("ul", {}, g.items.map((line) => h("li", {}, line)))]);

/** The line above what is open. On a phone it leads back to the list instead. */
export const pageBar = (path, ...tools) => h("div", { class: "bar" },
  h("a", { class: "back", href: `#${app.page}` }, icon("back"), app.title),
  h("p", { class: "path" }, path.filter(Boolean).map((p, i, all) => (i < all.length - 1 ? `${p} / ` : h("b", {}, p)))), tools);
export const section = (title, ...body) => h("section", {}, h("h2", {}, title), body);
/** Names and values. Empty ones are left out. */
export const facts = (pairs) => h("dl", {}, pairs.filter(([, v]) => v).map(([name, value]) => h("div", {}, h("dt", {}, name), h("dd", {}, value))));
/** The first column is text, the others are figures. */
export const table = (heads, rows) => h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", { scope: "col" }, x)))),
  h("tbody", {}, rows.map((cells) => h("tr", {}, cells.map((c) => h("td", {}, c))))));

let hiding;
/** A short line at the bottom of the window. `undo` adds a button that takes the change back. */
export function say(text, { undo, bad } = {}) {
  clearTimeout(hiding);
  const hide = () => $("say").replaceChildren();
  $("say").replaceChildren(h("div", { class: bad && "bad" }, text, (undo || bad) && h("button", { type: "button", onclick: () => { hide(); undo?.(); } }, undo ? "Undo" : "Close")));
  if (!bad) hiding = setTimeout(hide, undo ? 8000 : 4000);
}

/** Half-written forms survive a redraw and a look at another page. They are kept in memory only, and never for fields that hold a key. */
const drafts = new Map();
export function keepDraft(form, key) {
  for (const [name, value] of drafts.get(key) ?? []) form.elements[name].value = value;
  form.addEventListener("input", () => drafts.set(key, [...new FormData(form)]));
  return form;
}
export const dropDraft = (key) => drafts.delete(key);

/** Dialogs are for things that need full attention. A closed one keeps nothing: it may have shown or held a key. */
export function openDialog(title, ...content) {
  $("dialog").replaceChildren(h("h2", { id: "dialog-title" }, title), ...content.flat(Infinity).filter(Boolean));
  if (!$("dialog").open) $("dialog").showModal();
}
export const closeDialog = () => $("dialog").close();

export async function copy(text, target) {
  const label = target.textContent;
  try {
    await navigator.clipboard.writeText(text);
    target.textContent = "Copied";
  } catch {
    target.textContent = "Select the text and copy it";
  }
  setTimeout(() => { target.textContent = label; }, 1600);
}
