import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { handle, MAX_BODY, securityHeaders } from "./app.js";
import { ValidationError } from "./db.js";
import { createVault, seedDemoIntegration, syncAll } from "./integrations.js";
import { openDb } from "./node-db.js";
import { seedDemo, seedStarter } from "./seed.js";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const asset = (path) => readFileSync(join(publicDir, path === "/" ? "index.html" : path.slice(1)), "utf8");

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ValidationError("Request too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createApp(db, { demo = false, backup = () => {}, ...connections } = {}) {
  return createServer(async (req, res) => {
    const send = (status, body, type, headers = {}) => {
      res.writeHead(status, { "content-type": `${type}; charset=utf-8`, ...securityHeaders, ...headers });
      res.end(body);
    };
    // Local app without a login: only answer requests addressed to loopback (blocks DNS rebinding)...
    const host = req.headers.host ?? "";
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return send(403, JSON.stringify({ error: "Forbidden host." }), "application/json");
    // ...and only accept writes that another website cannot forge (checked in handle()).
    let body;
    const result = await handle(
      {
        method: req.method,
        path: new URL(req.url, "http://localhost").pathname,
        origin: req.headers.origin,
        trusted: `http://${host}`,
        contentType: req.headers["content-type"],
        authorization: req.headers.authorization,
        body: () => (body ??= readBody(req)),
      },
      { db, asset, demo, backup, ...connections },
    );
    send(result.status, result.body, result.type, result.headers);
  });
}

/** FOUNDER_OS_DATA if set, otherwise data/founder-os beside the application folder. */
export const dataDirFor = (env = process.env) =>
  resolve(env.FOUNDER_OS_DATA || fileURLToPath(new URL("../../data/founder-os", import.meta.url)));

async function main() {
  const demo = process.argv.includes("--demo");
  const dataDir = dataDirFor();
  const backups = join(dataDir, "backups");
  mkdirSync(backups, { recursive: true });
  // The data folder may sit inside a git checkout: make it ignore itself so figures are never committed.
  if (!existsSync(join(dataDir, ".gitignore"))) writeFileSync(join(dataDir, ".gitignore"), "*\n");
  const file = join(dataDir, demo ? "demo.db" : "founder.db");
  const fresh = !existsSync(file);
  const db = await openDb(file);
  if (fresh) await (demo ? seedDemo : seedStarter)(db);
  if (demo && !(await db.all("SELECT id FROM integrations")).length) await seedDemoIntegration(db); // also for older demo databases

  const backup = (label) => {
    if (demo) return;
    const stamp = new Date().toISOString().slice(0, label ? 19 : 10).replaceAll(":", "-");
    const target = join(backups, `founder-${stamp}${label ? `-${label}` : ""}.db`);
    if (!existsSync(target)) db.raw.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  };
  if (!fresh) backup();
  for (const old of readdirSync(backups).filter((n) => /^founder-\d{4}-\d{2}-\d{2}\.db$/.test(n)).sort().slice(0, -30)) {
    unlinkSync(join(backups, old)); // keep 30 daily backups
  }

  // Encrypts the keys of connected services. It is not in the database, so a copied backup does not reveal them.
  const keyFile = join(dataDir, "secret.key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });
  const vault = await createVault(readFileSync(keyFile, "utf8").trim());
  const syncNow = () => syncAll({ db, demo, vault, net: fetch }).catch(console.error);
  syncNow();
  setInterval(syncNow, 3_600_000).unref();

  const port = Number(process.env.PORT) || (demo ? 4401 : 4400);
  createApp(db, { demo, backup, vault }).listen(port, "127.0.0.1", () => {
    console.log(`Founder OS${demo ? " (DEMO DATA)" : ""}: http://localhost:${port}\nData: ${file}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
