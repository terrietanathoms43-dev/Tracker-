// Run from the existing VPS staging checkout. No credentials are printed.
import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync, realpathSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import dotenv from "dotenv";
import pg from "pg";

class SetupError extends Error {}
const fail = (message) => { throw new SetupError(message); };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const readEnv = (dir) => dotenv.parse(readFileSync(join(dir, ".env.local")));
const origin = (env) => new URL(env.BETTER_AUTH_URL || env.AUTH_URL).origin;
function identity(value) {
  const u = new URL(value);
  if (!["postgres:", "postgresql:"].includes(u.protocol)) fail("Expected a PostgreSQL database URL.");
  return u.hostname.toLowerCase().replace(/-pooler(?=\.)/, "").replace(/^(localhost|127\.0\.0\.1|\[::1\])$/, "local") + ":" + (u.port || "5432") + "/" + decodeURIComponent(u.pathname.slice(1));
}
function targets(env) {
  if (!env.DATABASE_URL) fail("DATABASE_URL is missing in a checkout.");
  return [env.DATABASE_URL, env.DATABASE_URL_DIRECT].filter(Boolean).map(identity);
}
const expected = new Map([["description", ["text", "NO"]], ["signoff", ["text", "NO"]], ["retired_at", ["timestamp with time zone", "YES"]]]);
async function inspect(client) {
  const { rows } = await client.query("select column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema='public' and table_name='workflow_policies'");
  if (!rows.length) fail("workflow_policies is missing; this is not the expected staging schema.");
  for (const row of rows) {
    if (!expected.has(row.column_name)) continue;
    const [type, nullable] = expected.get(row.column_name);
    if (row.data_type !== type || row.is_nullable !== nullable) fail("Existing policy column has an incompatible definition: " + row.column_name);
    if (row.column_name === "description" && row.column_default !== "''::text") fail("Existing description default is incompatible.");
    if (row.column_name === "signoff" && row.column_default !== "'signed'::text") fail("Existing signoff default is incompatible.");
  }
  return [...expected.keys()].filter((name) => !rows.some((row) => row.column_name === name));
}
async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--production-dir");
  if (i < 0 || !args[i + 1] || args[i + 1].startsWith("--")) fail("Usage: --production-dir /actual/production/checkout [--apply]");
  const staging = process.cwd();
  const production = resolve(args[i + 1]);
  if (git(staging, "branch", "--show-current") !== "staging" || git(production, "branch", "--show-current") !== "main") fail("Expected separate staging and main checkouts.");
  if (git(staging, "remote", "get-url", "origin") !== git(production, "remote", "get-url", "origin")) fail("Checkouts must use the same repository remote.");
  const envFile = join(staging, ".env.local");
  if (!lstatSync(envFile).isFile() || lstatSync(envFile).nlink !== 1 || realpathSync(envFile) === realpathSync(join(production, ".env.local"))) fail("Staging must have a separate regular .env.local file.");
  const env = readEnv(staging), prod = readEnv(production);
  if (!origin(env).startsWith("https://") || origin(env) === origin(prod)) fail("Staging must have a separate HTTPS origin.");
  const st = targets(env), pr = targets(prod);
  if (new Set(st).size !== 1 || st.some((target) => pr.includes(target))) fail("Database targets overlap or staging pooled/direct targets disagree.");
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL_DIRECT || env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  let client;
  try {
    client = await pool.connect();
    const missing = await inspect(client);
    console.log("Verified separate checkout settings for " + origin(env) + ". Missing policy columns: " + (missing.join(", ") || "none"));
    if (!args.includes("--apply")) { console.log("Read-only preflight complete. Independently confirm the target is staging before --apply."); return; }
    if (!missing.length) { console.log("All policy columns already match; no changes required."); return; }
    // Same explicitly verified connection for backup and migration, never inherited shell variables.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const dir = join(staging, "backups", "policy-" + new Date().toISOString().replace(/[:.]/g, "-"));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const { rows: tables } = await client.query("select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name");
    for (const { table_name: table } of tables) {
      const quoted = '"' + table.replaceAll('"', '""') + '"';
      const { rows } = await client.query("select * from public." + quoted);
      writeFileSync(join(dir, encodeURIComponent(table) + ".json"), JSON.stringify(rows, null, 2), { mode: 0o600, flag: "wx" });
    }
    await client.query("COMMIT");
    console.log("Backed up " + tables.length + " staging tables to " + dir);
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("ALTER TABLE public.workflow_policies ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS signoff text NOT NULL DEFAULT 'signed', ADD COLUMN IF NOT EXISTS retired_at timestamptz");
    if ((await inspect(client)).length) fail("Policy schema verification failed.");
    await client.query("COMMIT");
    console.log("Staging policy schema verified. Existing rows and production were not modified by this helper, apart from additive staging column defaults.");
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}
main().catch((error) => {
  console.error(error instanceof SetupError ? error.message : "Policy setup stopped. Check checkout paths, distinct database URLs, database access and backup permissions. No credentials are displayed.");
  process.exitCode = 1;
});
