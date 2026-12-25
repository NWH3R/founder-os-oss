/*
 * The integration catalogue, shared by the browser (forms, gallery) and the server (validation).
 * What each one does with its fields is in src/connectors.js. A `secret` field is stored encrypted and never sent back.
 */

const key = (label = "API key", help) => ({ name: "key", label, secret: true, help });
const field = (name, label, extra = {}) => ({ name, label, ...extra });
const hook = (help) => ({ name: "url", label: "Webhook URL", secret: true, help });

/** Read-only: Founder OS asks these services for figures. */
export const sources = {
  app: {
    name: "Your app", category: "Your app", gives: "Users, who is on now, sign-ups, revenue, recent events",
    fields: [field("url", "Endpoint address", { placeholder: "https://your-app.com/api/founder-os" }), key("Key", "The value of FOUNDER_OS_KEY in your app."),
      { ...key("Management key", "The value of FOUNDER_OS_MANAGE_KEY. Leave empty to only read."), name: "manage_key", optional: true }],
  },

  stripe: { name: "Stripe", category: "Payments", gives: "MRR and active subscriptions", fields: [key("Restricted key", "Create a restricted key with read access to Subscriptions only. Do not use your full secret key.")] },
  polar: { name: "Polar", category: "Payments", gives: "MRR, revenue, active subscriptions", fields: [key("Access token", "Organisation settings. Only the metrics:read scope is needed.")] },
  lemonsqueezy: { name: "Lemon Squeezy", category: "Payments", gives: "30-day and total revenue, active subscriptions", fields: [key("API key", "Settings, API. These keys have full access: Founder OS only reads.")] },
  paddle: { name: "Paddle", category: "Payments", gives: "Active, trial and past-due subscriptions", fields: [key("API key", "Developer tools, Authentication. Only subscription read permission is needed.")] },
  revenuecat: { name: "RevenueCat", category: "Payments", gives: "MRR, trials, subscriptions, active users", fields: [field("project", "Project ID", { placeholder: "proj1ab2c3d4" }), key("Secret API key (v2)", "Only charts_metrics:overview:read is needed.")] },

  posthog: { name: "PostHog", category: "Analytics", gives: "Active now, today and this week, recent people", fields: [field("region", "Region", { options: ["us", "eu"] }), field("project", "Project ID", { placeholder: "12345" }), key("Personal API key", "Only query:read is needed.")] },
  plausible: { name: "Plausible", category: "Analytics", gives: "Visitors now, 7 and 30 days", fields: [field("site", "Site domain", { placeholder: "your-app.com" }), key("Stats API key")] },
  umami: { name: "Umami Cloud", category: "Analytics", gives: "Visitors now and in the last 30 days", fields: [field("site", "Website ID"), key()] },
  fathom: { name: "Fathom", category: "Analytics", gives: "Visitors now", fields: [field("site", "Site ID", { placeholder: "ABCDEFGH" }), key("API token")] },

  clerk: { name: "Clerk", category: "Users", gives: "User count, recently active users", fields: [key("Secret key", "Clerk has no read-only key: this one has full access to your users. Prefer connecting your own app.")] },
  intercom: { name: "Intercom", category: "Users", gives: "Contact count and people", fields: [key("Access token")] },

  github: { name: "GitHub", category: "Development", gives: "Stars, forks, open issues, latest commits", fields: [field("repo", "Repository", { placeholder: "owner/name" }), { ...key("Token", "Only for private repositories: a fine-grained token with read access to Contents."), optional: true }] },
  npm: { name: "npm", category: "Development", gives: "Package downloads", fields: [field("package", "Package name", { placeholder: "your-package" })] },
  vercel: { name: "Vercel", category: "Development", gives: "Latest deployments and failures", fields: [field("team", "Team ID", { optional: true, placeholder: "team_..." }), key("Access token", "Vercel tokens are not read-only. Limit it to one team and set an expiry date.")] },
  sentry: { name: "Sentry", category: "Development", gives: "Unresolved errors", fields: [field("org", "Organisation slug"), key("Auth token", "Only event:read is needed.")] },
  linear: { name: "Linear", category: "Development", gives: "Open issues", fields: [key("Personal API key", "A read-only key is enough.")] },
  uptimerobot: { name: "UptimeRobot", category: "Development", gives: "Monitors up and down", fields: [key("API key", "The read-only key is enough.")] },
  betterstack: { name: "Better Stack", category: "Development", gives: "Monitors up and down", fields: [key("Uptime API token")] },

  resend: { name: "Resend", category: "Email", gives: "Delivery of your latest emails", fields: [key("API key", "Listing emails needs a full-access key.")] },
  brevo: { name: "Brevo", category: "Email", gives: "Contact count", fields: [key()] },
  mailchimp: { name: "Mailchimp", category: "Email", gives: "Subscribers and unsubscribes", fields: [key("API key", "Ends with your data centre, for example -us21.")] },
  kit: { name: "Kit", category: "Email", gives: "Subscriber count, newest subscribers", fields: [key("API key (v4)")] },
  beehiiv: { name: "beehiiv", category: "Email", gives: "Subscribers", fields: [key()] },
  mailerlite: { name: "MailerLite", category: "Email", gives: "Subscriber count", fields: [key("API token")] },

  hubspot: { name: "HubSpot", category: "Sales and scheduling", gives: "Contact count, newest contacts to copy over", fields: [key("Private app token", "Only crm.objects.contacts.read is needed.")] },
  pipedrive: { name: "Pipedrive", category: "Sales and scheduling", gives: "Newest people to copy over", fields: [key("API token")] },
  calcom: { name: "Cal.com", category: "Sales and scheduling", gives: "Upcoming bookings and who booked", fields: [key("API key", "Starts with cal_.")] },
  calendly: { name: "Calendly", category: "Sales and scheduling", gives: "Upcoming meetings", fields: [key("Personal access token")] },
  typeform: { name: "Typeform", category: "Sales and scheduling", gives: "Responses to one form", fields: [field("form", "Form ID", { placeholder: "The code in the form's address" }), key("Personal access token", "Only responses:read is needed.")] },
  tally: { name: "Tally", category: "Sales and scheduling", gives: "Submissions to your forms", fields: [key()] },
};

/** Outgoing: Founder OS sends a message when something happens in the CRM. `data` = the whole record, otherwise one line of text. */
export const destinations = {
  zapier: { name: "Zapier", category: "Automation", data: true, host: /^hooks\.zapier\.com$/, fields: [hook("In Zapier: new Zap, trigger Webhooks by Zapier, event Catch Hook.")] },
  make: { name: "Make", category: "Automation", data: true, host: /(^|\.)(make|integromat)\.com$/, fields: [hook("In Make: new scenario, module Webhooks, Custom webhook.")] },
  n8n: { name: "n8n", category: "Automation", data: true, fields: [hook("In n8n: a Webhook node, method POST. Use its production URL.")] },
  pipedream: { name: "Pipedream", category: "Automation", data: true, fields: [hook("In Pipedream: a workflow with an HTTP trigger.")] },
  activepieces: { name: "Activepieces", category: "Automation", data: true, fields: [hook("In Activepieces: a flow with the Catch Webhook trigger.")] },
  ifttt: { name: "IFTTT", category: "Automation", data: true, fields: [field("event", "Event name", { placeholder: "founder_os" }), key("Webhooks key", "In IFTTT: Webhooks service, Documentation.")] },
  webhook: { name: "Any webhook", category: "Automation", data: true, fields: [hook("Receives a JSON POST."), { name: "signing", label: "Signing secret", secret: true, optional: true, help: "If set, each request carries X-Founder-OS-Signature: sha256=HMAC of the body." }] },

  slack: { name: "Slack", category: "Notifications", host: /^hooks\.slack\.com$/, fields: [hook("In Slack: an app with Incoming Webhooks turned on.")] },
  discord: { name: "Discord", category: "Notifications", host: /^(discord|discordapp)\.com$/, fields: [hook("Channel settings, Integrations, Webhooks.")] },
  telegram: { name: "Telegram", category: "Notifications", fields: [field("chat", "Chat ID", { placeholder: "123456789" }), key("Bot token", "From @BotFather. Send your bot a message first.")] },
  teams: { name: "Microsoft Teams", category: "Notifications", fields: [hook("In Teams: Workflows, Post to a channel when a webhook request is received.")] },
  googlechat: { name: "Google Chat", category: "Notifications", host: /^chat\.googleapis\.com$/, fields: [hook("Space settings, Apps and integrations, Webhooks.")] },
  ntfy: { name: "ntfy", category: "Notifications", fields: [{ ...key("Topic", "Phone notifications without an account. Anyone who knows the topic can read it, so make it hard to guess.") }] },
  pushover: { name: "Pushover", category: "Notifications", fields: [field("user", "User key"), key("Application token")] },
};

export const eventTypes = {
  "contact.created": "New contact",
  "company.created": "New company",
  "deal.created": "New deal",
  "deal.stage_changed": "Deal changed stage",
  "deal.won": "Deal won",
  "deal.lost": "Deal lost",
  "activity.created": "Activity logged",
  "task.created": "New task",
  "task.done": "Task done",
};

export const promptTools = { "Claude Code": "CLAUDE.md", Codex: "AGENTS.md", Cursor: "the project rules", "Other AI tools": "any project instructions" };

const managing = `
MANAGING
Also accept POST on the same address, so I can run a few safe actions from Founder OS.
- POST uses a second key: "Authorization: Bearer <key>" compared with FOUNDER_OS_MANAGE_KEY, with the same rules as above. Generate it separately and store it the same way. The read key must never work for POST, nor this key for GET.
- Request: { "version": 1, "action": "user.suspend", "person_id": "<id from people, or null>", "input": { "days": 7 }, "request_id": "<UUID>" }
- Success: 200 { "ok": true, "message": "Suspended." }. Refused: 400, 404 or 409 with { "error": "<short reason I may see>" }.
- When FOUNDER_OS_MANAGE_KEY is configured, add to the GET response the actions this app supports:
  "actions": [
    { "id": "user.change_plan", "label": "Change plan", "target": "person", "description": "", "danger": false,
      "fields": [{ "name": "plan", "label": "New plan", "type": "select", "options": ["free", "pro"] }] },
    { "id": "app.maintenance_on", "label": "Turn on maintenance mode", "target": "app", "danger": true, "fields": [] }
  ]
  target is "person" or "app". Field types are text, number and select. Set "danger" for anything that stops someone using the app.
  Every person needs a stable "id". Optionally give a person "actions": ["user.suspend"] to list only what applies to them now.
- Good candidates, only where this app already has the concept: suspend and restore a user, change plan without charging, extend a trial, resend a verification email, maintenance mode, an announcement. List the ones you propose and wait for my approval before writing them.
- Never offer: deleting users or data, charging or refunding money, reading or setting passwords, signing in as a user, changing administrator rights, running queries or commands.
- Keep a fixed list of actions in the code and refuse everything else. Validate person_id and every input on the server. Refuse to act on administrator accounts.
- Call the same functions the app itself uses for each change, so that permissions, emails and billing stay consistent. Do not write to the tables directly when such a function exists.
- Store each request_id with its result for at least 24 hours. The same request_id again returns the stored result and changes nothing.
- Write an audit entry for each request: time, action, person id, result, and "Founder OS" as the actor. Never log the keys.
- Limit POST to 30 requests a minute.
`;

/** The prompt a founder pastes into a coding agent opened in their own app. */
export const connectPrompt = (tool, manage = false) => `Add a private status endpoint to this app so my CRM (Founder OS) can show live figures from it${manage ? " and manage it" : ". It is read-only"}.

First read ${promptTools[tool]} if present, then find out how this app does routing, database access, sessions, billing and tests. Follow those conventions and add no new dependency unless there is no alternative.

ENDPOINT
GET /api/founder-os (if this app's routes live elsewhere, use the closest equivalent and tell me the final address)

ACCESS
- Require the header "Authorization: Bearer <key>". Compare it with the environment variable FOUNDER_OS_KEY using a constant-time comparison.
- Missing or wrong key: 401 and no detail. FOUNDER_OS_KEY not set or shorter than 32 characters: 503. Never fall back to open access.
- GET must not change anything except the last-seen time described below.${manage ? "" : " Accept no other method."}
- Send "Cache-Control: no-store". Do not add CORS headers: the caller is a server.
- If this app has rate limiting, apply it (60 requests a minute is enough). If middleware requires a signed-in user, exempt this exact path only.

RESPONSE (JSON, status 200)
{
  "version": 1,
  "app": "<app name>",
  "generated_at": "<ISO 8601 time>",
  "currency": "EUR",
  "metrics": {
    "active_now": 0,        // people seen in the last 5 minutes
    "active_24h": 0,
    "active_7d": 0,
    "users_total": 0,
    "users_new_24h": 0,
    "users_new_7d": 0,
    "paying_customers": 0,
    "mrr_cents": 0          // monthly recurring revenue, in cents of "currency"
  },
  "people": [               // most recently seen first, at most 100
    { "id": "", "name": "", "email": "", "plan": "", "status": "", "last_seen_at": "<ISO 8601>", "created_at": "<ISO 8601>" }
  ],
  "events": [               // newest first, at most 50, for example sign-ups, upgrades and cancellations
    { "at": "<ISO 8601>", "type": "signup", "text": "New sign-up on the Pro plan" }
  ]
}
- Leave out any metric this app cannot answer truthfully. Never return an invented, estimated or placeholder number.
- You may add up to 10 more numeric metrics that matter for this app. Names ending in _cents are shown as money and names ending in _pct as a percentage.
- Count real customers only: leave out test, internal and deleted accounts if the app can tell them apart.

LAST SEEN
If the app does not record when a user was last active, add a last_seen_at column with a migration, and update it from the authenticated request path at most once a minute per user, without slowing the request down or failing it. Show me the migration before running it against any shared or production database.

PRIVACY AND SPEED
- Never return passwords, password hashes, tokens, payment details, IP addresses, or the content of messages or documents.
- Use a few indexed, aggregate queries. Do not load whole tables. Add an index if one is missing.

KEY
Generate the key with a cryptographically secure generator (32 random bytes as hex) and put it in the local, git-ignored environment file as FOUNDER_OS_KEY. Add only the name, without a value, to the example environment file. Never commit the key, log it or print it in the chat: tell me which file it is in.
${manage ? managing : ""}
TESTS
Cover: no key, wrong key, key not configured, correct key, the shape of the response, and that no sensitive field is included.${manage ? " For POST also: the read key is refused, an unknown action, a wrong input, a protected account, the same request_id twice changes things once, and an audit entry is written." : ""}

Do not deploy. When finished, tell me: the files you changed, any migration to run, the full address to enter in Founder OS, and that I must add FOUNDER_OS_KEY${manage ? " and FOUNDER_OS_MANAGE_KEY" : ""} to my hosting provider and deploy.`;
