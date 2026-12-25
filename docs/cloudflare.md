# Running Founder OS on Cloudflare

The same app can run as a Cloudflare Worker with a D1 database, behind Cloudflare Access. The local version
(`npm start`) is unchanged and remains the default. Both share `src/db.js`, `src/app.js` and `public/`.

**Status:** the Worker ran on the local Workers runtime (`wrangler dev`, emulated D1) and in mocked tests, and a
deployed copy was confirmed to serve nothing (HTTP 503) while Access is unconfigured. The Access login path has
not been tested against real Cloudflare Access. Treat your first deployment as a trial.

## What it needs

| Item | Notes |
|---|---|
| Cloudflare account, Workers Free plan | Free limits at time of writing: 100,000 requests/day; D1 5 M rows read and 100,000 rows written per day, 5 GB. Check current limits before relying on them. |
| D1 database `founder-os` | One new database. Nothing else in your account is used or touched. |
| Zero Trust organisation, Free plan | Needed for Cloudflare Access (free up to 50 users). Cloudflare asks for a payment method on file during sign-up even on the Free plan. **You enter that yourself.** |

## Why Access is mandatory

Founder OS has no login of its own. Locally it is safe only because it listens on `127.0.0.1`. On the internet it
must sit behind Access. The Worker enforces this itself: it verifies the Access token (signature, issuer,
audience, expiry) on **every** request, including the page and scripts, and serves nothing (HTTP 503) until
`TEAM_DOMAIN` and `POLICY_AUD` are set. Optional `ALLOWED_EMAILS` (comma separated) narrows it to named people
even if the Access policy is widened by mistake.

## Steps (you run these; each creates something in your account)

```powershell
cd worker
npm install
npx wrangler login
npx wrangler d1 create founder-os --jurisdiction=eu
```

1. Put the printed `database_id` into `worker/wrangler.jsonc`.
2. `npx wrangler deploy`. The Worker answers 503 "Access is not configured" until step 4. That is intended.
3. In the dashboard: **Zero Trust** → create your organisation (Free plan). Then **Workers & Pages → founder-os →
   Settings → Domains & Routes → workers.dev → Enable Cloudflare Access**, and under *Manage Cloudflare Access*
   allow only your own email address.
4. Copy the Access application's **Audience (AUD) tag** and your team domain
   (`https://<team>.cloudflareaccess.com`). Set them on the Worker (dashboard variables, or
   `npx wrangler secret put TEAM_DOMAIN` / `POLICY_AUD` / `ALLOWED_EMAILS`).
5. To use integrations, set the key that encrypts stored service keys:
   `node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))" | npx wrangler secret put SECRETS_KEY`.
   Without it, everything else works but services cannot be connected. If you replace it later, connect them again.
6. Open the Worker URL, sign in, then move your data: in the **local** app use *Settings → Backup and export
   → Download JSON*; in the **cloud** app use *Restore* on the same page. Check the numbers match before you rely on it.

## Operating notes

- **Backups:** D1 has point-in-time recovery (Time Travel). Keep using *Download JSON* for a copy outside
  Cloudflare. The local daily backup files do not exist on the cloud copy.
- **Two copies:** the local and cloud databases are separate. Pick one as the source of truth, or you will have
  to reconcile them by hand. Other tools that read the local file never see the cloud copy.
- **Local testing:** `worker/.dev.vars` containing `DEV_ALLOW_LOCALHOST=1` lets `npx wrangler dev` skip Access, and
  only for requests addressed to localhost. Never put that variable in `wrangler.jsonc` or the dashboard.
- **Queries per request:** the free plan limits queries per Worker invocation; schema setup, exports and imports use
  D1 batches, which count as one query.
- **Integrations:** an hourly job (`triggers` in `wrangler.jsonc`) records the daily figures. With many connections it
  can reach the free plan's limit on requests per run; the rest update when you open *Apps*. Connections and keys are
  not part of the JSON export, so add them again on the cloud copy.
- **Zapier, Make and other tools sending to Founder OS:** they call `POST /api/in`, but Access stops them first. In
  Zero Trust, add a second self-hosted application for the same hostname with the path `api/in` and a policy with the
  action *Bypass* for *Everyone*. The Worker still checks the incoming key itself, and admits that one path only. This
  step has not been tested against real Cloudflare Access.
- **Not covered:** custom domains, DNS and email alerts.
