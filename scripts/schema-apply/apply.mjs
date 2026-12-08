import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, renameSync, rmSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { readAdditiveSql } from "./validate.mjs";

const [target, commit, file, path, backups] = process.argv.slice(2);
const ledger = "trackwise_ops.schema_changes";

function pgEnvironment() {
  const url = new URL(process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname.includes("-pooler")) {
    throw new Error("Configure a direct PostgreSQL connection for schema changes.");
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("PG")));
  delete env.DATABASE_URL;
  delete env.DATABASE_URL_DIRECT;
  return {
    ...env,
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: url.searchParams.get("sslmode") || "require",
    PGCHANNELBINDING: url.searchParams.get("channel_binding") || "prefer",
    PGCONNECT_TIMEOUT: "15",
    PGAPPNAME: "trackwise-schema-apply",
  };
}

function main() {
  if (!["production", "staging"].includes(target) || !/^[a-f0-9]{40}$/.test(commit) ||
      !/^[a-z0-9][a-z0-9_-]{0,79}\.sql$/.test(file)) throw new Error("Invalid approved change.");
  const { source, sql } = readAdditiveSql(path);
  const digest = createHash("sha256").update(source).digest("hex");
  const env = pgEnvironment();

  function run(bin, args, input) {
    const result = spawnSync(bin, args, { env, input, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      // Connection or tool diagnostics can include database details. Keep Actions output generic.
      throw new Error(`${bin} failed (exit ${result.status ?? result.signal}). Ask an operator to inspect the target database and VPS.`);
    }
    return result.stdout.trim();
  }

  function query(sql) {
    return run("psql", ["-X", "--no-password", "--quiet", "--tuples-only", "--no-align", "--set=ON_ERROR_STOP=1", "--file=-"], sql);
  }

  const exists = query(`SELECT to_regclass('${ledger}') IS NOT NULL;`) === "t";
  if (exists) {
    const applied = query(`SELECT digest FROM ${ledger} WHERE filename = '${file}';`);
    if (applied === digest) {
      console.log(`${file} was already applied to ${target}.`);
      return;
    }
    if (applied) throw new Error("This filename is already recorded with different SQL. Use a new change file.");
  }

  const dir = join(backups, target);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const disk = statfsSync(dir);
  const size = Number(query("SELECT pg_database_size(current_database());"));
  const reserve = 2 * 1024 ** 3;
  if (!Number.isSafeInteger(size) || size <= 0 || disk.bavail * disk.bsize - size < reserve) {
    throw new Error("Insufficient verified backup space. No schema change was made.");
  }
  const stamp = new Date().toISOString().replace(/[^0-9A-Z]/g, "");
  const name = `${stamp}-${commit.slice(0, 12)}-${file.slice(0, -4)}.dump`;
  const destination = join(dir, name);
  const partial = `${destination}.partial`;
  try {
    run("pg_dump", ["--no-password", "--format=custom", "--no-owner", "--no-privileges", "--file", partial]);
    chmodSync(partial, 0o600);
    run("pg_restore", ["--list", partial]);
    renameSync(partial, destination);
  } finally {
    rmSync(partial, { force: true });
  }
  console.log(`Private ${target} backup saved as ${name}.`);

  query(`BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '90s';
CREATE SCHEMA IF NOT EXISTS trackwise_ops;
CREATE TABLE IF NOT EXISTS ${ledger} (
  filename text PRIMARY KEY,
  digest text NOT NULL,
  commit_sha text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ${ledger} (filename, digest, commit_sha) VALUES ('${file}', '${digest}', '${commit}');
${sql}
COMMIT;`);
  console.log(`Applied ${file} to ${target}.`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof TypeError ? "Invalid database configuration." : error.message);
  process.exitCode = 1;
}
