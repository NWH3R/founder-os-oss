import { destinations, eventTypes } from "../public/integrations.js";

/*
 * What each integration does. Runs on Node and on Cloudflare Workers, so only web standards are used.
 * Sources return { metrics: [{ key, label, value, unit }], people: [...], events: [...] }; unit is "count", "pct"
 * or a currency code (the value is then in the smallest unit, for example cents).
 */

/** A message that is safe to store and show. It never contains an address, because some addresses are secrets. */
export class ConnectError extends Error {
  constructor(message, retry = false) {
    super(message);
    this.retry = retry;
  }
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_ANSWER = 1_000_000;

export function checkUrl(text, host) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new ConnectError("That is not a full web address.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.has(url.hostname))) throw new ConnectError("The address must start with https:// (http is allowed for localhost only).");
  if (url.username || url.password) throw new ConnectError("Remove the user name and password from the address.");
  if (host && !host.test(url.hostname)) throw new ConnectError("That address does not belong to this service.");
  return url;
}

async function readText(res) {
  if (!res.body) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_ANSWER) throw new ConnectError("The answer is too large (over 1 MB).");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** One request with a time limit, a size limit and no redirects (a redirect could carry the key to another site). */
async function send(net, address, { method = "GET", headers = {}, body, explain = false } = {}) {
  const url = checkUrl(address);
  let res;
  let text;
  try {
    res = await net(url, {
      method,
      headers: { accept: "application/json", "user-agent": "founder-os", ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    text = await readText(res);
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    throw new ConnectError(e?.name === "TimeoutError" ? "No answer within 10 seconds." : "Could not reach the service.", true);
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new ConnectError("The address redirects elsewhere. Enter the final address.");
  if (res.status === 401 || res.status === 403) throw new ConnectError(`The key was refused (${res.status}). Check the key and its permissions.`);
  if (explain && res.status >= 400 && res.status < 500) {
    let words = "";
    try {
      words = clean(JSON.parse(text).error);
    } catch { /* no reason given */ }
    if (words) throw new ConnectError(`The app refused: ${words}`);
  }
  if (res.status === 400 || res.status === 422) throw new ConnectError(`The service rejected the request (${res.status}). Check the key and the other fields.`);
  if (res.status === 404) throw new ConnectError("Not found (404). Check the address or ID.");
  if (res.status === 429) throw new ConnectError("The service asked to slow down (429). Try again later.", true);
  if (!res.ok) throw new ConnectError(`The service answered with an error (${res.status}).`, res.status >= 500);
  return text;
}

const count = (key, label, value) => ({ key, label, value, unit: "count" });
const pct = (key, label, value) => ({ key, label, value, unit: "pct" });
const cash = (key, label, value, currency) => ({ key, label, value, unit: String(currency).toLowerCase() });
const clean = (v, max = 200) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
const time = (v) => {
  const t = typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : Date.parse(v);
  return Number.isFinite(t) && Math.abs(t) < 8.64e15 ? new Date(t).toISOString() : null;
};
const person = (p) => ({ name: clean(p.name), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email) ? clean(p.email) : "", plan: clean(p.plan), status: clean(p.status), last_seen_at: time(p.last_seen_at), created_at: time(p.created_at) });
const ACTION = /^[a-z][a-z0-9_.-]{0,59}$/;
const FIELD = /^[a-z][a-z0-9_]{0,39}$/;
const fits = (pattern, v) => typeof v === "string" && pattern.test(v);
/** What the owner's app says it allows. The app checks every request again: this list only draws the buttons. */
const action = (a) => ({
  id: a.id, label: clean(a.label, 60) || a.id, target: a.target, description: clean(a.description, 300), danger: a.danger === true,
  fields: rows(a.fields).filter((f) => fits(FIELD, f?.name)).slice(0, 6).map((f) => ({ name: f.name, label: clean(f.label, 60) || f.name, type: ["number", "select"].includes(f.type) ? f.type : "text", optional: f.optional === true, options: rows(f.options).slice(0, 50).map((o) => clean(o, 100)) })),
});
const event = (at, type, text) => ({ at: time(at), type: clean(type, 40), text: clean(text, 300) });
const rows = (v) => (Array.isArray(v) ? v : []);

/** Answers come from other systems, so every list is checked, shortened and reduced to the known fields. */
const tidy = ({ metrics = [], people = [], events = [] }) => ({
  metrics: metrics.filter((m) => Number.isFinite(m.value) && /^(count|pct|[a-z]{3})$/.test(m.unit)).slice(0, 30).map((m) => ({ ...m, key: clean(m.key, 60), label: clean(m.label, 60) })),
  people: people.filter((p) => p && typeof p === "object").slice(0, 100).map(person),
  events: events.slice(0, 50),
});

const appLabels = { active_now: "On now", active_24h: "Active today", active_7d: "Active this week", users_total: "Users", users_new_24h: "New today", users_new_7d: "New this week", paying_customers: "Paying", mrr_cents: "MRR" };
function appSnapshot(answer) {
  if (answer?.version !== 1 || !answer.metrics || typeof answer.metrics !== "object") throw new ConnectError("The endpoint answered, but not in the Founder OS format. Run the prompt again in your app.");
  const currency = /^[A-Za-z]{3}$/.test(answer.currency ?? "") ? answer.currency : "eur";
  const label = (k) => {
    const words = k.replace(/_(cents|pct)$/, "").replaceAll("_", " ");
    return appLabels[k] ?? words.charAt(0).toUpperCase() + words.slice(1);
  };
  return {
    metrics: Object.entries(answer.metrics).map(([k, v]) => (k.endsWith("_cents") ? cash : k.endsWith("_pct") ? pct : count)(k, label(k), v, currency)),
    people: rows(answer.people),
    app: clean(answer.app, 80),
    actions: rows(answer.actions).filter((a) => fits(ACTION, a?.id) && ["person", "app"].includes(a.target)).slice(0, 20).map(action),
    events: rows(answer.events).filter((e) => e && typeof e === "object").map((e) => event(e.at, e.type, e.text)),
  };
}

const perMonth = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
async function stripe({ key }, get) {
  const totals = {};
  let active = 0;
  let unpriced = 0;
  let after = "";
  for (let page = 0; ; page++) {
    if (page === 20) throw new ConnectError("More than 2,000 active subscriptions: too many to add up here.");
    const list = await get(`https://api.stripe.com/v1/subscriptions?status=active&limit=100${after}`, bearer(key));
    for (const sub of rows(list.data)) {
      active++;
      for (const item of rows(sub.items?.data)) {
        const { unit_amount: amount, currency, recurring } = item.price ?? {};
        if (!Number.isFinite(amount) || !perMonth[recurring?.interval] || recurring.usage_type === "metered") unpriced++;
        else totals[currency] = (totals[currency] ?? 0) + (amount * (item.quantity ?? 1) * perMonth[recurring.interval]) / (recurring.interval_count || 1);
      }
    }
    if (!list.has_more || !list.data?.length) break;
    after = `&starting_after=${encodeURIComponent(list.data.at(-1).id)}`;
  }
  return {
    metrics: [
      ...Object.entries(totals).map(([currency, v]) => cash(`mrr_${currency}`, "MRR before discounts", Math.round(v), currency)),
      count("active", "Active subscriptions", active),
      ...(unpriced ? [count("unpriced", "Usage-based items, not in MRR", unpriced)] : []),
    ],
  };
}

const bearer = (key) => ({ headers: { authorization: `Bearer ${key}` } });
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const enc = encodeURIComponent;
const monitors = (list, state) => ({
  metrics: [count("up", "Monitors up", list.filter((m) => state(m) === "up").length), count("down", "Monitors down", list.filter((m) => state(m) === "down").length)],
});

const pull = {
  app: async ({ url, key }, get) => appSnapshot(await get(url, bearer(key))),
  stripe,
  polar: async ({ key }, get) => {
    const { periods, totals } = await get(`https://api.polar.sh/v1/metrics/?start_date=${day(-29)}&end_date=${day(0)}&interval=day`, bearer(key));
    const last = rows(periods).at(-1) ?? {};
    return { metrics: [cash("mrr", "MRR", last.monthly_recurring_revenue, "usd"), cash("revenue_30d", "Revenue, 30 days", totals?.revenue, "usd"), count("active", "Active subscriptions", last.active_subscriptions), count("orders_30d", "Orders, 30 days", totals?.orders)] };
  },
  lemonsqueezy: async ({ key }, get) => {
    const auth = { headers: { ...bearer(key).headers, accept: "application/vnd.api+json" } };
    const stores = rows((await get("https://api.lemonsqueezy.com/v1/stores", auth)).data).map((s) => s.attributes ?? {});
    const subs = await get("https://api.lemonsqueezy.com/v1/subscriptions?filter[status]=active&page[size]=1", auth);
    const sum = (k) => stores.reduce((t, s) => t + (s[k] ?? 0), 0);
    return { metrics: [cash("revenue_30d", "Revenue, 30 days", sum("thirty_day_revenue"), "usd"), cash("revenue_total", "Revenue, all time", sum("total_revenue"), "usd"), count("sales_30d", "Sales, 30 days", sum("thirty_day_sales")), count("active", "Active subscriptions", subs.meta?.page?.total)] };
  },
  paddle: async ({ key }, get) => {
    const total = async (status) => (await get(`https://api.paddle.com/subscriptions?status=${status}&per_page=1`, bearer(key))).meta?.pagination?.estimated_total;
    const [active, trialing, late] = await Promise.all(["active", "trialing", "past_due"].map(total));
    return { metrics: [count("active", "Active subscriptions", active), count("trialing", "Trials", trialing), count("past_due", "Past due", late)] };
  },
  revenuecat: async ({ project, key }, get) => {
    const { metrics, currency } = await get(`https://api.revenuecat.com/v2/projects/${enc(project)}/metrics/overview`, bearer(key));
    // Money arrives in whole units here, not in cents.
    return { metrics: rows(metrics).map((m) => (m.unit === "$" ? cash(m.id, m.name, Math.round(m.value * 100), currency ?? "usd") : count(m.id, m.name, m.value))) };
  },
  posthog: async ({ region, project, key }, get) => {
    const query = (sql) => get(`https://${region === "eu" ? "eu" : "us"}.posthog.com/api/projects/${enc(project)}/query/`, { ...bearer(key), method: "POST", body: { query: { kind: "HogQLQuery", query: sql } } });
    const [totals, recent] = await Promise.all([
      query("select uniqIf(person_id, timestamp > now() - interval 5 minute), uniqIf(person_id, timestamp > now() - interval 1 day), uniq(person_id) from events where timestamp > now() - interval 7 day"),
      query("select person.properties.name as name, person.properties.email as email, max(timestamp) as seen from events where timestamp > now() - interval 1 day and person.properties.email is not null group by name, email order by seen desc limit 50"),
    ]);
    const [now, today, week] = rows(totals.results)[0] ?? [];
    return { metrics: [count("active_now", "On now", now), count("active_24h", "Active today", today), count("active_7d", "Active this week", week)], people: rows(recent.results).map(([name, email, seen]) => ({ name, email, last_seen_at: seen })) };
  },
  plausible: async ({ site, key }, get) => {
    const range = async (date_range) => rows((await get("https://plausible.io/api/v2/query", { ...bearer(key), method: "POST", body: { site_id: site, metrics: ["visitors", "pageviews"], date_range } })).results)[0]?.metrics ?? [];
    const [now, week, month] = await Promise.all([get(`https://plausible.io/api/v1/stats/realtime/visitors?site_id=${enc(site)}`, bearer(key)), range("7d"), range("30d")]);
    return { metrics: [count("active_now", "Visitors now", now), count("visitors_7d", "Visitors, 7 days", week[0]), count("visitors_30d", "Visitors, 30 days", month[0]), count("views_30d", "Page views, 30 days", month[1])] };
  },
  umami: async ({ site, key }, get) => {
    const base = `https://api.umami.is/v1/websites/${enc(site)}`;
    const [now, stats] = await Promise.all([get(`${base}/active`, bearer(key)), get(`${base}/stats?startAt=${Date.now() - 30 * 86_400_000}&endAt=${Date.now()}`, bearer(key))]);
    const plain = (v) => v?.value ?? v; // older versions wrap each figure in { value, prev }
    return { metrics: [count("active_now", "Visitors now", now.visitors), count("visitors_30d", "Visitors, 30 days", plain(stats.visitors)), count("views_30d", "Page views, 30 days", plain(stats.pageviews))] };
  },
  fathom: async ({ site, key }, get) => ({ metrics: [count("active_now", "Visitors now", (await get(`https://api.usefathom.com/v1/current_visitors?site_id=${enc(site)}`, bearer(key))).total)] }),
  clerk: async ({ key }, get) => {
    const base = "https://api.clerk.com/v1/users";
    const [all, week, users] = await Promise.all([get(`${base}/count`, bearer(key)), get(`${base}/count?last_active_at_after=${Date.now() - 7 * 86_400_000}`, bearer(key)), get(`${base}?order_by=-last_active_at&limit=50`, bearer(key))]);
    return {
      metrics: [count("users_total", "Users", all.total_count), count("active_7d", "Active this week", week.total_count)],
      people: rows(users).map((u) => ({ name: [u.first_name, u.last_name].filter(Boolean).join(" "), email: (rows(u.email_addresses).find((e) => e.id === u.primary_email_address_id) ?? rows(u.email_addresses)[0])?.email_address, last_seen_at: u.last_active_at, created_at: u.created_at })),
    };
  },
  intercom: async ({ key }, get) => {
    const list = await get("https://api.intercom.io/contacts?per_page=50", { headers: { ...bearer(key).headers, "intercom-version": "2.11" } });
    return { metrics: [count("contacts", "Contacts", list.total_count)], people: rows(list.data).map((c) => ({ name: c.name, email: c.email, status: c.role, last_seen_at: c.last_seen_at, created_at: c.created_at })) };
  },
  github: async ({ repo, key }, get) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ConnectError("Write the repository as owner/name.");
    const auth = key ? bearer(key) : {};
    const info = await get(`https://api.github.com/repos/${repo}`, auth);
    const commits = info.size ? await get(`https://api.github.com/repos/${repo}/commits?per_page=10`, auth) : [];
    return { metrics: [count("stars", "Stars", info.stargazers_count), count("forks", "Forks", info.forks_count), count("issues", "Open issues and pull requests", info.open_issues_count)], events: rows(commits).map((c) => event(c.commit?.committer?.date, "commit", clean(c.commit?.message).split("\n")[0])) };
  },
  npm: async ({ package: name }, get) => {
    if (!/^(@[\w.-]+\/)?[\w.-]+$/.test(name)) throw new ConnectError("That is not an npm package name.");
    const [d, w, m] = await Promise.all(["last-day", "last-week", "last-month"].map((r) => get(`https://api.npmjs.org/downloads/point/${r}/${name}`)));
    return { metrics: [count("downloads_1d", "Downloads, last day", d.downloads), count("downloads_7d", "Downloads, 7 days", w.downloads), count("downloads_30d", "Downloads, 30 days", m.downloads)] };
  },
  vercel: async ({ team, key }, get) => {
    const list = rows((await get(`https://api.vercel.com/v7/deployments?limit=20${team ? `&teamId=${enc(team)}` : ""}`, bearer(key))).deployments);
    const state = (d) => d.readyState ?? d.state;
    return { metrics: [count("failed", "Failed, of the last 20", list.filter((d) => state(d) === "ERROR").length), count("building", "Building now", list.filter((d) => ["BUILDING", "QUEUED", "INITIALIZING"].includes(state(d))).length)], events: list.map((d) => event(d.created, clean(state(d)).toLowerCase(), `${clean(d.name)}${d.target === "production" ? " (production)" : ""}`)) };
  },
  sentry: async ({ org, key }, get) => {
    const issues = rows(await get(`https://sentry.io/api/0/organizations/${enc(org)}/issues/?query=is:unresolved&statsPeriod=14d&limit=100`, bearer(key)));
    return { metrics: [count("unresolved", issues.length === 100 ? "Unresolved, 14 days (100 or more)" : "Unresolved, 14 days", issues.length)], events: issues.map((i) => event(i.lastSeen, i.level, i.title)) };
  },
  linear: async ({ key }, get) => {
    const query = "{ issues(first: 100, orderBy: updatedAt, filter: { completedAt: { null: true }, canceledAt: { null: true } }) { nodes { identifier title updatedAt state { name } } } }";
    const answer = await get("https://api.linear.app/graphql", { method: "POST", headers: { authorization: key }, body: { query } });
    if (answer.errors) throw new ConnectError("Linear refused the request. Check the key.");
    const nodes = rows(answer.data?.issues?.nodes);
    return { metrics: [count("open", nodes.length === 100 ? "Open issues (100 or more)" : "Open issues", nodes.length)], events: nodes.map((i) => event(i.updatedAt, i.state?.name, `${i.identifier} ${i.title}`)) };
  },
  uptimerobot: async ({ key }, get) => monitors(rows((await get("https://api.uptimerobot.com/v3/monitors?limit=100", bearer(key))).data), (m) => (/down/i.test(m.status) ? "down" : clean(m.status).toLowerCase())),
  betterstack: async ({ key }, get) => monitors(rows((await get("https://uptime.betterstack.com/api/v2/monitors?per_page=100", bearer(key))).data), (m) => m.attributes?.status),
  resend: async ({ key }, get) => {
    const list = rows((await get("https://api.resend.com/emails?limit=100", bearer(key))).data);
    const had = (...names) => list.filter((e) => names.includes(e.last_event)).length;
    return { metrics: [count("sent", "Latest emails checked", list.length), count("bounced", "Bounced", had("bounced")), count("complained", "Marked as spam", had("complained"))], events: list.map((e) => event(e.created_at, e.last_event, e.subject)) };
  },
  brevo: async ({ key }, get) => ({ metrics: [count("contacts", "Contacts", (await get("https://api.brevo.com/v3/contacts?limit=1", { headers: { "api-key": key } })).count)] }),
  mailchimp: async ({ key }, get) => {
    const centre = key.match(/-([a-z]{2,4}\d{1,3})$/)?.[1];
    if (!centre) throw new ConnectError("The key should end with your data centre, for example -us21.");
    const lists = rows((await get(`https://${centre}.api.mailchimp.com/3.0/lists?count=100`, bearer(key))).lists);
    const sum = (k) => lists.reduce((t, l) => t + (l.stats?.[k] ?? 0), 0);
    return { metrics: [count("subscribers", "Subscribers", sum("member_count")), count("unsubscribed", "Unsubscribed", sum("unsubscribe_count")), count("audiences", "Audiences", lists.length)] };
  },
  kit: async ({ key }, get) => {
    const list = await get("https://api.kit.com/v4/subscribers?include_total_count=true&per_page=50", { headers: { "x-kit-api-key": key } });
    return { metrics: [count("subscribers", "Active subscribers", list.pagination?.total_count)], people: rows(list.subscribers).map((s) => ({ name: s.first_name, email: s.email_address, status: s.state, created_at: s.created_at })) };
  },
  beehiiv: async ({ key }, get) => ({
    metrics: rows((await get("https://api.beehiiv.com/v2/publications?expand=stats", bearer(key))).data).map((p, i) => count(`subscribers_${i}`, `${clean(p.name, 40)}: subscribers`, p.stats?.active_subscriptions)),
  }),
  mailerlite: async ({ key }, get) => ({ metrics: [count("subscribers", "Subscribers", (await get("https://connect.mailerlite.com/api/subscribers?limit=0", bearer(key))).total)] }),
  hubspot: async ({ key }, get) => {
    const list = await get("https://api.hubapi.com/crm/v3/objects/contacts/search", { ...bearer(key), method: "POST", body: { limit: 100, sorts: [{ propertyName: "createdate", direction: "DESCENDING" }], properties: ["firstname", "lastname", "email", "createdate"] } });
    return { metrics: [count("contacts", "Contacts", list.total)], people: rows(list.results).map(({ properties: p = {} }) => ({ name: [p.firstname, p.lastname].filter(Boolean).join(" "), email: p.email, created_at: p.createdate })) };
  },
  pipedrive: async ({ key }, get) => {
    const list = rows((await get("https://api.pipedrive.com/api/v2/persons?limit=100&sort_by=add_time&sort_direction=desc", { headers: { "x-api-token": key } })).data);
    return { metrics: [count("people", list.length === 100 ? "People (100 or more)" : "People", list.length)], people: list.map((p) => ({ name: p.name, email: (rows(p.emails).find((e) => e.primary) ?? rows(p.emails)[0])?.value, created_at: p.add_time })) };
  },
  calcom: async ({ key }, get) => {
    const list = rows((await get("https://api.cal.com/v2/bookings?status=upcoming&take=100", { headers: { ...bearer(key).headers, "cal-api-version": "2026-05-01" } })).data);
    return { metrics: [count("upcoming", "Upcoming bookings", list.length)], people: list.flatMap((b) => rows(b.attendees)).map((a) => ({ name: a.name, email: a.email })), events: list.map((b) => event(b.start, "booking", b.title)) };
  },
  calendly: async ({ key }, get) => {
    const { resource } = await get("https://api.calendly.com/users/me", bearer(key));
    const list = rows((await get(`https://api.calendly.com/scheduled_events?user=${enc(resource?.uri)}&status=active&sort=start_time:asc&count=100&min_start_time=${enc(new Date().toISOString())}`, bearer(key))).collection);
    return { metrics: [count("upcoming", "Upcoming meetings", list.length)], events: list.map((m) => event(m.start_time, "meeting", m.name)) };
  },
  typeform: async ({ form, key }, get) => {
    const list = await get(`https://api.typeform.com/forms/${enc(form)}/responses?page_size=25`, bearer(key));
    return { metrics: [count("responses", "Responses", list.total_items)], events: rows(list.items).map((r) => event(r.submitted_at, "response", "New response")) };
  },
  tally: async ({ key }, get) => {
    const forms = rows((await get("https://api.tally.so/forms", bearer(key))).items);
    return { metrics: [count("submissions", "Submissions", forms.reduce((t, f) => t + (f.numberOfSubmissions ?? 0), 0)), count("forms", "Forms", forms.length)] };
  },
};

/** Fetches a source. `net` is the fetch function to use. */
export async function fetchSource(kind, fields, net) {
  const get = async (url, options) => {
    const text = await send(net, url, options);
    try {
      return JSON.parse(text);
    } catch {
      throw new ConnectError("The address answered with something other than JSON.");
    }
  };
  const pulled = await pull[kind](fields, get);
  const result = tidy(pulled);
  if (kind === "app") {
    const known = pulled.people.filter((p) => p && typeof p === "object");
    result.people = result.people.map((p, i) => ({ ...p, id: clean(known[i].id), ...(Array.isArray(known[i].actions) ? { actions: known[i].actions.filter((a) => fits(ACTION, a)).slice(0, 20) } : {}) }));
    Object.assign(result, { app: pulled.app, actions: pulled.actions });
  }
  if (!result.metrics.length && !result.people.length && !result.events.length) throw new ConnectError("The service answered, but without any figures.");
  return result;
}

/**
 * Asks the owner's app to do one thing. Never repeated automatically: when the answer is lost, the change may have
 * happened, and the caller has to say so. The app uses `request_id` to do a repeated request only once.
 */
export async function runAction({ url, manage_key: key }, request, net) {
  if (!fits(ACTION, request.action)) throw new ConnectError("Unknown action.");
  const unsure = "The app did not confirm the change. It may or may not have happened: check the app.";
  let text;
  try {
    text = await send(net, url, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: { version: 1, ...request }, explain: true });
  } catch (e) {
    throw e.retry && !/429/.test(e.message) ? new ConnectError(unsure) : e;
  }
  let answer;
  try {
    answer = JSON.parse(text);
  } catch { /* handled below */ }
  if (answer?.ok !== true) throw new ConnectError(answer?.error ? `The app refused: ${clean(answer.error)}` : unsure);
  return clean(answer.message);
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
const utf8 = (text) => new TextEncoder().encode(text);
export const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", utf8(text)));
export async function hmac(secret, text) {
  const k = await crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, utf8(text)));
}

const message = {
  slack: (f, text) => [f.url, { text: text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") }], // so a name like <!channel> cannot ping anyone
  discord: (f, text) => [f.url, { content: text, allowed_mentions: { parse: [] } }],
  telegram: (f, text) => [`https://api.telegram.org/bot${enc(f.key).replaceAll("%3A", ":")}/sendMessage`, { chat_id: f.chat, text }],
  teams: (f, text) => [f.url, { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text, wrap: true }] } }] }],
  googlechat: (f, text) => [f.url, { text: text.replaceAll("<", "‹").replaceAll(">", "›") }],
  ntfy: (f, text) => ["https://ntfy.sh/", { topic: f.key, title: "Founder OS", message: text }],
  pushover: (f, text) => ["https://api.pushover.net/1/messages.json", { token: f.key, user: f.user, title: "Founder OS", message: text }],
  ifttt: (f, _text, data) => [`https://maker.ifttt.com/trigger/${enc(f.event)}/json/with/key/${enc(f.key)}`, data],
};

/** Sends one event. Automation tools get the record, notification tools get one line of text. */
export async function deliver(kind, fields, data, net, wait = 2000) {
  const [url, content] = (message[kind] ?? ((f) => [f.url, data]))(fields, data.text, data);
  checkUrl(url, destinations[kind].host);
  const body = JSON.stringify(content);
  const headers = fields.signing ? { "x-founder-os-signature": `sha256=${await hmac(fields.signing, body)}` } : {};
  try {
    await send(net, url, { method: "POST", body, headers });
  } catch (e) {
    if (!e.retry) throw e;
    await new Promise((r) => setTimeout(r, wait));
    await send(net, url, { method: "POST", body, headers });
  }
}

export const isEvent = (name) => Object.hasOwn(eventTypes, name);
