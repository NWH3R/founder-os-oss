# Contributing

Small, focused changes are welcome. Open an issue first for anything large.

## Principles

- **No runtime dependencies** in the app root. The `worker/` folder may use `jose`; `wrangler` is dev-only.
- Money is whole cents. Never use floating point for amounts.
- One definition per module in `public/schema.js` drives the database, forms, tables and exports.
- No invented data. Demo data must be obviously fictional and live only in `src/seed.js` and `seedDemoIntegration`.
- Validate input at the boundary (`src/db.js`). Keep `src/app.js` free of Node-only and Cloudflare-only APIs.

## Setup and tests

Needs Node 24 or later.

```
npm test
cd worker && npm install && npm test
```

Worker tests use a simulated D1 and locally signed Access tokens. Say in your pull request what you tested
against, and do not claim behaviour on real Cloudflare services that you did not test.

## Pull requests

Include tests for new logic and update the README or `docs/` where behaviour changes. By contributing you
agree your work is released under the MIT License.
