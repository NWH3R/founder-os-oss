# Security

Founder OS has not been independently audited. It has no login of its own.

- **Local use:** the server binds to `127.0.0.1` and rejects foreign `Host` and `Origin` headers. Anyone who can
  use your computer account can read the database file, which is not encrypted.
- **Cloudflare use:** the Worker verifies a Cloudflare Access token on every request and serves nothing until
  `TEAM_DOMAIN` and `POLICY_AUD` are set. The one exception is `POST /api/in`, which needs an incoming key instead and
  can only add or update records. See `docs/cloudflare.md`.
- **Connected services:** keys are encrypted in the database, and the encryption key is kept outside it. Anyone who can
  use your computer account can still use them. A management key can run every action that your app offers. See `docs/integrations.md`.
- Do not expose the local server on a network or through a tunnel without an authenticating layer in front.

## Reporting a vulnerability

Please report privately through GitHub's **Security → Report a vulnerability** on this repository, not in a
public issue. Include what you found, how to reproduce it and the version or commit. Do not include real
personal or financial data. This is a small volunteer project: expect a reply within about a week, with no
guaranteed fix time.

Never commit secrets. `worker/.dev.vars`, `.env` files and the `data/` folder are ignored by git.
