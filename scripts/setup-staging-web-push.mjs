// Run from the actual VPS staging checkout, as the app user, after checking the target.
// Can be piped from git show before the feature is merged (see docs/WEB-PUSH.md).
import { execFileSync } from "node:child_process";
import { createECDH } from "node:crypto";
import { readFileSync, appendFileSync, chmodSync, lstatSync, realpathSync } from "node:fs";
import { resolve, join } from "node:path";
import dotenv from "dotenv";
import pg from "pg";

const args = process.argv.slice(2);
const get = (name) => args[args.indexOf(name) + 1];
class SetupError extends Error {}
function fail(message) { throw new SetupError(message); }
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const readEnv = (dir) => dotenv.parse(readFileSync(join(dir, ".env.local")));
const origin = (env) => new URL(env.BETTER_AUTH_URL || env.AUTH_URL).origin;
function dbIdentity(value) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/-pooler(?=\.)/, "").replace(/^(localhost|127\.0\.0\.1|\[::1\])$/, "local");
  return host + ":" + (url.port || "5432") + "/" + decodeURIComponent(url.pathname.slice(1));
}
function dbTargets(env) {
  if (!env.DATABASE_URL) fail("DATABASE_URL must exist in the checkout's own .env.local.");
  return [env.DATABASE_URL, env.DATABASE_URL_DIRECT].filter(Boolean).map(dbIdentity);
}
function existingKeys(env) {
  const pub = env.WEB_PUSH_PUBLIC_KEY;
  const priv = env.WEB_PUSH_PRIVATE_KEY;
  if (!pub && !priv) return null;
  if (!pub || !priv) fail("Incomplete existing VAPID pair; ask the operator to repair it without rotating valid keys.");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(priv, "base64url"));
  if (!ecdh.getPublicKey().equals(Buffer.from(pub, "base64url"))) fail("Existing VAPID key pair does not match.");
  return pub;
}
async function main() {
  if (!args.includes("--production-dir") || !args.includes("--subject")) {
    fail("Usage: --production-dir /actual/production/checkout --subject mailto:operator@example.com [--apply]");
  }
  const staging = process.cwd();
  const production = resolve(get("--production-dir"));
  const subject = get("--subject");
  if (!/^mailto:[^\s@]+@[^\s@]+$/.test(subject)) fail("Provide a real operator mailto: contact.");
  if (git(staging, "branch", "--show-current") !== "staging" || git(production, "branch", "--show-current") !== "main") {
    fail("Run from the staging checkout and supply the separate main checkout path.");
  }
  if (git(staging, "remote", "get-url", "origin") !== git(production, "remote", "get-url", "origin")) fail("The two checkouts must use the same repository remote.");
  const envFile = join(staging, ".env.local");
  if (!lstatSync(envFile).isFile() || lstatSync(envFile).nlink !== 1 || realpathSync(envFile) === realpathSync(join(production, ".env.local"))) fail("Staging .env.local must be a separate regular file.");
  const env = readEnv(staging);
  const prod = readEnv(production);
  if (!origin(env).startsWith("https://") || origin(env) === origin(prod)) fail("Staging must have its own HTTPS origin.");
  const stagingTargets = dbTargets(env), productionTargets = dbTargets(prod);
  if (stagingTargets.some((target) => productionTargets.includes(target))) fail("Staging and production point at the same database. Stop.");
  if (new Set(stagingTargets).size !== 1) fail("Staging pooled and direct connection targets do not match.");
  const currentKey = existingKeys(env);
  if (env.WEB_PUSH_SUBJECT && env.WEB_PUSH_SUBJECT !== subject) fail("Existing WEB_PUSH_SUBJECT differs; do not overwrite it silently.");
  if (currentKey && currentKey === prod.WEB_PUSH_PUBLIC_KEY) fail("Staging and production must use separate VAPID pairs.");
  if (!args.includes("--apply")) {
    console.log("Preflight passed for " + origin(env) + ". No changes made. Re-run with --apply after confirming the staging database and taking a backup.");
    return;
  }

  // Exact additive change matching db/schema.ts, usable before merging the PR into staging.
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL_DIRECT || env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.notification_push_subscriptions (
        endpoint text PRIMARY KEY,
        session_id text NOT NULL UNIQUE REFERENCES public.sessions(id) ON DELETE CASCADE,
        p256dh text NOT NULL,
        auth text NOT NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
  } finally { await pool.end(); }
  const lines = [];
  if (!currentKey) {
    const pair = createECDH("prime256v1");
    pair.generateKeys();
    const privateKey = pair.getPrivateKey();
    const padded = Buffer.concat([Buffer.alloc(32 - privateKey.length), privateKey]);
    lines.push("WEB_PUSH_PUBLIC_KEY=" + pair.getPublicKey().toString("base64url"), "WEB_PUSH_PRIVATE_KEY=" + padded.toString("base64url"));
  }
  if (!env.WEB_PUSH_SUBJECT) lines.push("WEB_PUSH_SUBJECT=" + subject);
  if (lines.length) {
    const file = join(staging, ".env.local");
    chmodSync(file, 0o600);
    appendFileSync(file, "\n# TrackWise Web Push (staging)\n" + lines.join("\n") + "\n");
  }
  console.log("Staging push table and VAPID configuration prepared. No secret values displayed. Merge only after approval and green CI.");
}
main().catch((error) => {
  // Do not echo error strings that might contain a database URL or credential.
  console.error(error instanceof SetupError ? error.message : "Staging Web Push setup stopped. Check checkout paths, distinct DB URLs, HTTPS origin, contact, and database availability locally. No production operations are performed by this script.");
  process.exitCode = 1;
});
