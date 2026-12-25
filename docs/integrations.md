# Integrations

Founder OS connects to other tools in three directions. All requests are made by the Founder OS server, never by the
browser.

| Direction | What for | Where |
|---|---|---|
| Your app and services → Founder OS (it asks them) | Live figures, people, events | *Live*, *Integrations* |
| Founder OS → other tools (it sends) | Start a Zap, post to Slack | *Integrations* |
| Other tools → Founder OS (they send) | Add contacts, deals, tasks | *Integrations → New incoming key* |

**Testing status.** Each request was written from the service's official documentation and tested with simulated
answers. Each service's address and sign-in method was confirmed by sending an invalid key and being refused. GitHub
and npm were also read for real, because they need no key. No other service has been tested with a real account, so
check the first figures you see against the service itself.

## Connect your app

1. *Live → Connect your app*, choose your coding tool and copy the prompt.
2. Paste it into Claude Code, Codex, Cursor or another tool opened in **your app's** project. It adds
   `GET /api/founder-os`, creates a key called `FOUNDER_OS_KEY` and writes tests.
3. Review the change, add `FOUNDER_OS_KEY` to your hosting provider and deploy.
4. Enter the address and the key. Founder OS checks the endpoint before saving.

The page updates every minute while it is open. "On now" means seen in the last five minutes.

### Endpoint format

`GET` with `Authorization: Bearer <key>`, answering:

```json
{
  "version": 1,
  "currency": "EUR",
  "metrics": { "active_now": 3, "users_total": 1204, "mrr_cents": 129900, "churn_pct": 2.5 },
  "people": [{ "name": "", "email": "", "plan": "", "status": "", "last_seen_at": "", "created_at": "" }],
  "events": [{ "at": "", "type": "signup", "text": "" }]
}
```

Any numeric metric is shown. Names ending in `_cents` are money and names ending in `_pct` are percentages. At most
30 metrics, 100 people and 50 events are read.

## Send events

Choose the events for each destination: new contact, company, deal, activity or task; deal changed stage, won or lost;
task done. CSV imports and restores do not send events.

- **Automation tools** (Zapier, Make, n8n, Pipedream, Activepieces, IFTTT, any webhook) receive the whole record,
  including names, emails and notes:

  ```json
  { "event": "deal.stage_changed", "sent_at": "...", "text": "Deal changed stage: ...", "previous_stage": "lead",
    "record": { "id": 1, "title": "...", "company": "...", "stage": "won", "value": 125.5, "billing": "monthly" } }
  ```

- **Notification tools** (Slack, Discord, Telegram, Teams, Google Chat, ntfy, Pushover) receive one line of text.
- With a signing secret, *Any webhook* adds `X-Founder-OS-Signature: sha256=<HMAC-SHA256 of the body, in hex>`.
- A failed delivery is tried once more after a server error or a time-out, then shown under *Connected*. Events are not
  queued: one that fails twice is lost.

## Receive records

Create a key under *New incoming key*. It is shown once. Then:

```
POST /api/in
Authorization: Bearer fos_in_...
Content-Type: application/json

{ "type": "contact", "name": "Ada Example", "email": "ada@example.com", "company": "Example Ltd" }
```

- `type`: contact, company, deal, activity, task, idea or lead. The other names are the field names in
  `public/schema.js`. They can also be sent inside `"data": { }`.
- `company` creates the company if it is new. `business` must exist. `contact_email` links a deal or activity to a
  contact. `value` is in euros, for example `1250.50`.
- A contact whose email exists is updated instead of duplicated. *Do not contact* is never undone this way.
- The key can only add and update records. It cannot read or delete anything.
- The version on your computer accepts requests from that computer only. For Zapier, Make and other internet tools use
  the Cloudflare version: see `docs/cloudflare.md`.

## Keys and privacy

- Keys, webhook addresses and tokens are encrypted (AES-256-GCM) before they are stored. They are never shown again,
  and are not in exports. Incoming keys are stored only as a hash.
- On your computer the encryption key is `secret.key` in the data folder. This protects copied databases and backups.
  It does not protect against someone who can use your Windows account. Without this file, connect the services again.
- Use the least powerful key a service offers. The form says which permission is needed, and warns where a service has
  no read-only key.
- People from connected sources are shown and then forgotten. They are stored only if you add them to your contacts.
  Figures are stored once a day for the small graphs.
- Requests need `https` (or `http` to this computer), do not follow redirects, and stop after 10 seconds or 1 MB.
- *MRR* from Stripe is before discounts and excludes usage-based prices. It is separate from *MRR & ARR* in Founder OS,
  which counts only what you enter there.

## Not included

- **Google Analytics, Google Calendar, Gmail, QuickBooks, Salesforce:** they need an OAuth application. Use Zapier or
  Make.
- **Supabase, Firebase and other databases:** their server keys can change everything. Use your app's endpoint.
- **Gumroad:** the answer format could not be confirmed from its documentation.
