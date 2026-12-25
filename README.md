# Founder OS

A private, local business command centre: revenue and expenses, MRR, tasks, milestones, goals, decisions, weekly
reviews, a small CRM, and live figures from your own app and the services you use. No account, no cloud, no
dependencies. Optionally runs on Cloudflare (see below).

**Status: early, single-user, unaudited.** There is no login. It is safe only on `127.0.0.1` or behind an
authenticating proxy such as Cloudflare Access. It is not an accounting or tax system. MIT licensed: see
`LICENSE`. Security reports: see `SECURITY.md`. Contributions: see `CONTRIBUTING.md`.

## Run

Needs Node 24 or later. No install step.

```powershell
npm start
```

Open http://localhost:4400, or double-click `start.cmd`.

Demonstration data (separate database, marked at the top of every page, port 4401):

```powershell
npm run demo
```

Tests:

```powershell
npm test                 # app and storage
cd worker; npm install; npm test   # Cloudflare Worker (mocked D1 and Access)
```

## Appearance

Three panes: the areas, a list, and what is open. Click a line and it opens beside the list. On a phone you see one
pane at a time.

*Settings → Appearance* has the light and dark theme (it follows your system until you choose) and a **background
picture** for the sidebar: any common image type, up to 30 MB. The picture is made smaller in your browser and kept in
that browser's storage only. It is not sent to the server, saved in the database or included in exports, so each
device or browser has its own.

## Your data

- Stored in `data\founder-os\founder.db`, in the folder **beside** this application folder (for example:
  `<parent of the cloned folder>\data\founder-os`). It is outside this repository, so it is never pushed.
- To store it elsewhere, set `FOUNDER_OS_DATA` to an absolute path, for example
  `[Environment]::SetEnvironmentVariable('FOUNDER_OS_DATA', 'E:\FounderData', 'User')`, then open a new window.
  Avoid cloud-synced folders: syncing a live SQLite file can corrupt it.
- To move existing data: stop the app, copy the whole data folder, point `FOUNDER_OS_DATA` at the copy, check your
  records, and only then delete the original.
- A daily copy is made in `backups\` at start-up (30 kept). These are on the same disk: also use
  *Settings → Backup and export → Download JSON* and keep that file somewhere else.
- Your records are not encrypted. Anyone using your Windows account can read them. Keys of connected services are
  encrypted in the database with `secret.key`, a file beside it (see `docs/integrations.md`).

## How the numbers work

- **Subscriptions a month (MRR)**: sum of the monthly value of subscriptions active today. A year is that times 12.
- **Revenue, expenses, profit**: only from the records under *Money → Transactions* (cash basis).
  Subscriptions never create revenue automatically, so enter money when it actually arrives.
- One currency (euro). Convert other currencies before entering them.
- Amounts are stored as whole cents. Not an accounting or tax system.

## CRM

- **Today**: every follow-up, task, next step, milestone, expected close and decision to review, by date. Late ones come
  first. *Mark done* opens the next line, and *Undo* takes it back.
- **Deals**: a list by stage, or a board. Each deal shows its next step, or how long it has been quiet (no completed
  activity for 14 days). Open a deal to see the person, the history and what comes next.
- **Moving deals**: click a stage on the deal's page, or drag its card on the board. While you drag, **Won** and **Lost**
  appear at the bottom. On touch screens, drag the dots on the card. A closed deal gets today as its close date, and
  reopening it clears the date.
- **Amounts**: monthly and one-off deal values are kept apart, never added together. The weighted forecast uses the
  deal's own probability, or the stage default (lead 10%, qualified 25%, proposal 50%, negotiation 75%). These
  defaults are guesses, not measured win rates. A won deal does not create a subscription or revenue; enter those
  yourself.
- **Activities**: calls, emails, meetings and notes, either *done* or *planned*. Write what happened on the page of a
  deal or a person, and it is added to their history.
- **Contacts**: one email per contact (case-insensitive). With your app connected, a contact also shows whether they are
  using it now. *Outreach = do not contact* marks someone who opted out. Deleting a contact also deletes the
  activities logged against them (for erasure requests); deleting a company keeps its contacts and deals and clears
  the link.
- **Leads**: a plain list of prospects, separate from deals.
- **Businesses**: choose one in the sidebar to see only its records and figures.
- **Search**: Ctrl+K (Cmd+K on a Mac) finds any company, contact, deal, task or other record by name or email. Move with
  the arrow keys and press Enter to open it. The arrow keys also move through every list.
- **Import**: *Companies → Contacts → Import CSV* takes a header row and the columns Name, Company, Role, Email, Phone,
  Source, Outreach, Note (comma or semicolon separated). Unknown company names are created, existing emails are
  skipped, and one invalid row cancels the whole import. A backup is saved first.
- No email sending or syncing: *Email* opens your mail program. Nothing leaves this computer unless you connect a service
  under *Integrations*. Email and phone are stored as plain text.

## Your app and integrations

- **Apps**: who is using your app now, users, sign-ups, revenue and recent events, plus figures from connected
  services. *Connect your app* gives you a prompt for Claude Code, Codex, Cursor or another tool. It builds a private
  endpoint in your app; you then enter its address and key. Connect several apps to see them together.
- **Managing**: with a second key, run the actions your app allows from the page of a person or an app, such as
  suspending a user or turning on maintenance mode, in one app or several at once.
- **Integrations**: 30 services to read figures from (Stripe, Polar, PostHog, Plausible, Clerk, GitHub, Vercel, Sentry,
  HubSpot, Cal.com and others), 14 places to send events to (Zapier, Make, n8n, Pipedream, IFTTT, Slack, Discord,
  Telegram, Teams and others), and keys that let other tools add records.

The services were tested with simulated answers, not with real accounts. Details, limits and the request formats are
in `docs/integrations.md`.

## Cloudflare

The app can also run as a Cloudflare Worker with D1 behind Cloudflare Access: see `docs/cloudflare.md`. It is
tested with simulated services and on the local Workers runtime, not against a live Cloudflare account by this
project's tests. The local version is unchanged.

## First run

One placeholder business ("My first business") is created for you to rename or delete. No financial figures,
goals or dates are pre-filled. `npm run demo` starts a separate database filled with obviously fictional data.

## Security

Binds to `127.0.0.1` only and has **no login**. It rejects foreign `Host` and `Origin` headers, so other
websites cannot read or write your data. Do not expose it on a network or through a tunnel without adding
authentication first.

## Extending

`public/schema.js` defines every module: add a field there and the database column, form, table and export
follow. Calculations are in `public/metrics.js`, storage in `src/db.js`, routes in `src/app.js`. The interface is
`public/app.js` (the panes, Today, search, settings), `public/records.js` (records, the board, money),
`public/connect.js` (apps and integrations) and `public/ui.js` (shared parts). To add a service, describe it in
`public/integrations.js` and write its request in `src/connectors.js`.
Renaming or changing the type of an existing field needs a manual migration.
