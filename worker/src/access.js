import { createRemoteJWKSet, jwtVerify } from "jose";

const keySets = new Map();
const remoteKeys = (teamDomain) => {
  if (!keySets.has(teamDomain)) keySets.set(teamDomain, createRemoteJWKSet(new URL("/cdn-cgi/access/certs", teamDomain)));
  return keySets.get(teamDomain);
};

const refuse = (status, message) => ({ ok: false, status, message });
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Admits a request only if Cloudflare Access signed it for this application. Fails closed: with no
 * TEAM_DOMAIN and POLICY_AUD configured, nothing is served. `keys(teamDomain)` returns the key set and is replaceable for tests.
 *
 * DEV_ALLOW_LOCALHOST=1 (put it in worker/.dev.vars, never in wrangler.jsonc) skips the check, but only
 * for requests addressed to localhost, so a mistaken production setting still cannot open the app.
 */
export async function authenticate(request, env, keys = remoteKeys) {
  const url = new URL(request.url);
  if (env.DEV_ALLOW_LOCALHOST === "1" && LOCAL_HOSTS.has(url.hostname)) return { ok: true, email: "local-development" };
  const team = env.TEAM_DOMAIN;
  const aud = env.POLICY_AUD;
  if (!team || !aud || new URL(team).protocol !== "https:") return refuse(503, "Access is not configured. Nothing is served until it is.");
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return refuse(403, "Sign in through Cloudflare Access.");
  try {
    const { payload } = await jwtVerify(token, keys(team), {
      issuer: team,
      audience: aud,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    });
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
    const allowed = (env.ALLOWED_EMAILS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(email)) return refuse(403, "This account is not allowed.");
    return { ok: true, email };
  } catch {
    return refuse(403, "Invalid Access token.");
  }
}
