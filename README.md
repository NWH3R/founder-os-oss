# Founder OS

A private, local business command centre: revenue and expenses, MRR, tasks, milestones, goals, decisions, weekly
reviews and a small CRM. No account, no cloud, no dependencies. Optionally runs on Cloudflare (see below).

**Status: early, single-user, unaudited.** There is no login. It is safe only on `127.0.0.1` or behind an
authenticating proxy such as Cloudflare Access. It is not an accounting or tax system. MIT licensed: see
`LICENSE`. Security reports: see `SECURITY.md`. Contributions: see `CONTRIBUTING.md`.

## Run

Needs Node 24 or later. No install step.

```powershell
npm start
```

Open http://localhost:4400, or double-click `start.cmd`.

Demonstration data (separate database, marked with a banner, port 4401):

```powershell
npm run demo
```

Tests:

```powershell
npm test                 # app and storage
cd worker; npm install; npm test   # Cloudflare Worker (mocked D1 and Access)
```

## Your data

- Stored in `data\founder-os\founder.db`, in the folder **beside** this application folder (for example:
  `<parent of the cloned folder>\data\founder-os`). It is outside this repository, so it is never pushed.
- To store it elsewhere, set `FOUNDER_OS_DATA` to an absolute path, for example
  `[Environment]::SetEnvironmentVariable('FOUNDER_OS_DATA', 'E:\FounderData', 'User')`, then open a new window.
  Avoid cloud-synced folders: syncing a live SQLite file can corrupt it.
- To move existing data: stop the app, copy the whole data folder, point `FOUNDER_OS_DATA` at the copy, check your
  records, and only then delete the original.
- A daily copy is made in `backups\` at start-up (30 kept). These are on the same disk: also use
  **Backup and export → Download JSON** and keep that file somewhere else.
- Not encrypted. Anyone using your Windows account can read it.

## How the numbers work

- **MRR**: sum of the monthly value of subscriptions active today. **ARR** = MRR × 12.
- **Revenue, expenses, profit**: only from records under *Revenue & expenses* (cash basis).
  Subscriptions never create revenue automatically, so enter money when it actually arrives.
- One currency (euro). Convert other currencies before entering them.
- Amounts are stored as whole cents. Not an accounting or tax system.

## CRM

Four modules, all in the sidebar: **Companies**, **Contacts**, **Deals**, **Activities**, plus a **CRM** page that
brings them together.

- **CRM page**: open deals and pipeline value, weighted forecast, deals won this year, win rate; follow-ups that are
  due (with a *Done* button); a board of open deals by stage (change a deal's stage with its drop-down); open deals
  that have gone quiet (no completed activity for 14 days); recently closed deals.
- **Activities**: calls, emails, meetings and notes, either *done* or *planned*. A planned activity dated today or
  earlier is a follow-up. Open a contact or deal to see its history and log a new activity.
- **Money**: monthly and one-off deal values are kept apart, never added together. The weighted forecast uses the
  deal's own probability, or the stage default (lead 10%, qualified 25%, proposal 50%, negotiation 75%). These
  defaults are guesses, not measured win rates. A won deal does not create MRR or revenue; enter those yourself.
- **Contacts**: one email per contact (case-insensitive). *Outreach = do not contact* marks someone who opted out.
  Deleting a contact also deletes the activities logged against them (for erasure requests); deleting a company
  keeps its contacts and deals and clears the link.
- **Import**: *Contacts → Import CSV* takes a header row and the columns Name, Company, Role, Email, Phone, Source,
  Outreach, Note (comma or semicolon separated). Unknown company names are created, existing emails are skipped, and
  one invalid row cancels the whole import. A backup is saved first.
- The older **Pipeline** module is a plain prospect list and is unchanged. It is separate from Deals.
- No email sending or syncing: nothing leaves this computer. Email and phone are stored as plain text.

## Cloudflare

The app can also run as a Cloudflare Worker with D1 behind Cloudflare Access: see `docs/cloudflare.md`. It is not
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
follow. Calculations are in `public/metrics.js`, storage in `src/db.js`, routes in `src/app.js`.
Renaming or changing the type of an existing field needs a manual migration.
