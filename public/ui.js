/* Building blocks shared by app.js and connect.js. */

export const $ = (id) => document.getElementById(id);

/** DOM builder. Text is always inserted as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const svg = ["svg", "rect", "line", "polyline", "text", "title", "g", "circle"].includes(tag);
  const el = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === false || v === undefined || v === null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const eur = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
export const money = (cents) => eur.format((cents ?? 0) / 100);
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Initials on a colour taken from the name, so the same person always looks the same. */
export function avatar(name) {
  const text = (name ?? "").trim();
  const words = text.split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words.at(-1)[0] : text.slice(0, 2)).toUpperCase() || "?";
  let hue = 0;
  for (const c of text) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  const el = h("span", { class: "avatar", "aria-hidden": "true" }, initials);
  el.style.setProperty("--h", hue);
  return el;
}
export async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  return json;
}

export const header = (title, ...actions) => h("div", { class: "head" }, h("h1", {}, title), h("div", { class: "actions" }, actions));
export const stat = (label, value, hint, tone) =>
  h("div", { class: "stat" }, h("div", { class: "label" }, label), h("div", { class: `value ${tone ?? ""}` }, value), h("div", { class: "hint" }, hint ?? ""));
export const panel = (title, ...body) => h("section", { class: "panel" }, h("h2", {}, title), body);
export const empty = (text) => h("p", { class: "empty" }, text);
export const table = (heads, rows) =>
  h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", { class: x.num && "num" }, x.label ?? x)))), h("tbody", {}, rows)));
