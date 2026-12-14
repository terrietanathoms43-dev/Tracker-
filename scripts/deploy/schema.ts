/**
 * Brings the database up to db/schema.ts during a deploy, when that is safe to do unattended.
 *
 *   npx tsx scripts/deploy/schema.ts              (deploy.sh, inside the new release, before the build)
 *   npm run db:auto -- --dry-run                  (anyone: print what a deploy would do, change nothing)
 *
 * It asks drizzle-kit what `db:push` would run and sorts each statement:
 *   - additive (new tables, nullable or defaulted columns, enum values, indexes, constraints): applied, after a
 *     JSON backup of every table, in one transaction (enum values first, on their own);
 *   - drops (tables, columns, indexes, constraints, enums the code no longer has): skipped with a warning, so
 *     nothing is lost by a deploy; an operator drops them by hand when they are sure;
 *   - anything else (renames, type changes, NOT NULL on old rows, truncates): nothing is applied and the deploy
 *     stops before the build, while the live app keeps running.
 *
 * Exit codes: 0 the database is ready (changed or not), 2 an operator is needed, 1 something failed.
 * Reads DATABASE_URL_DIRECT, else DATABASE_URL, from .env.local like drizzle.config.ts. Prints hosts only.
 */
import "../load-env";
import { createWriteStream, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import Module, { createRequire } from "node:module";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";
import { is } from "drizzle-orm";
import { getTableConfig, isPgEnum, PgTable } from "drizzle-orm/pg-core";
import type { pushSchema as PushSchema } from "drizzle-kit/api";
import { Pool, type PoolClient } from "pg";
import * as schema from "../../db/schema";

const OPERATOR = 2;
const dryRun = process.argv.includes("--dry-run");
const environment = process.env.TRACKWISE_SCHEMA_ENV ?? "this";
const backupRoot = process.env.TRACKWISE_SCHEMA_BACKUPS ?? path.join("backups", "schema");
const KEEP_BACKUPS = 10;

class NeedsOperator extends Error {}

const say = (line: string) => console.log(`[schema] ${line}`);

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!url) {
  say("No DATABASE_URL in .env.local.");
  process.exit(1);
}
const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15_000 });

/**
 * drizzle-kit's `pushSchema` (0.31) drops the parameters of the queries it reads the database with, so the
 * one parameterised query (the name of a composite primary key) fails on any database that has such a table.
 * `drizzle-kit push` itself is fine. The fix is one line, applied in memory to drizzle-kit's own code; if a
 * later drizzle-kit changes that line, this stops instead of guessing.
 */
function loadPushSchema(): typeof PushSchema {
  const file = createRequire(path.resolve("package.json")).resolve("drizzle-kit/api");
  const source = readFileSync(file, "utf8");
  const start = source.indexOf("var pushSchema = async");
  const broken = "const res = await drizzleInstance.execute(sql.raw(query));";
  const at = source.indexOf(broken, start);
  if (start < 0 || at < 0 || at - start > 1000) throw new Error(`drizzle-kit's pushSchema has changed (${file}); check scripts/deploy/schema.ts.`);
  const patched = `${source.slice(0, at)}const res = await drizzleInstance.execute(query, params);${source.slice(at + broken.length)}`;
  const loaded = new Module(file) as Module & { _compile(code: string, filename: string): void };
  loaded.filename = file;
  loaded.paths = (Module as unknown as { _nodeModulePaths(dir: string): string[] })._nodeModulePaths(path.dirname(file));
  loaded._compile(patched, file);
  return (loaded.exports as { pushSchema: typeof PushSchema }).pushSchema;
}

type Kind = "same" | "enum-value" | "apply" | "skip" | "stop";
interface Step {
  sql: string;
  kind: Kind;
  why?: string;
}

const bare = (name: string) => name.split(".").pop()!.replace(/"/g, "");

/** The code's view of the public schema: tables with their columns and unique constraints, and enum names. */
function codeSchema() {
  const tables = new Map<string, { columns: Set<string>; uniques: Set<string> }>();
  const enums = new Set<string>();
  for (const value of Object.values(schema)) {
    if (isPgEnum(value)) enums.add(value.enumName);
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    if (config.schema && config.schema !== "public") continue;
    const uniques = new Set(config.uniqueConstraints.map((u) => u.getName()!));
    for (const column of config.columns) {
      if (column.isUnique) uniques.add(column.uniqueName ?? `${config.name}_${column.name}_unique`);
    }
    tables.set(config.name, { columns: new Set(config.columns.map((c) => c.name)), uniques });
  }
  return { tables, enums };
}

interface DbColumn {
  table_name: string;
  column_name: string;
  is_nullable: "YES" | "NO";
  column_default: string | null;
}

async function databaseSchema(client: PoolClient) {
  const columns = await client.query<DbColumn>(
    `select c.table_name, c.column_name, c.is_nullable, c.column_default
       from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`,
  );
  const tables = new Map<string, Map<string, DbColumn>>();
  for (const row of columns.rows) {
    if (!tables.has(row.table_name)) tables.set(row.table_name, new Map());
    tables.get(row.table_name)!.set(row.column_name, row);
  }
  const enums = await client.query<{ name: string }>(
    `select t.typname as name from pg_type t join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public' and t.typtype = 'e'`,
  );
  const uniques = await client.query<{ name: string }>(
    `select c.conname as name from pg_constraint c join pg_namespace n on n.oid = c.connamespace
      where n.nspname = 'public' and c.contype = 'u'`,
  );
  const keys = await client.query<{ name: string; columns: string }>(
    `select c.conname as name,
            (select string_agg(a.attname, ',' order by k.i)
               from unnest(c.conkey) with ordinality k(n, i)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) as columns
       from pg_constraint c join pg_namespace n on n.oid = c.connamespace
      where n.nspname = 'public' and c.contype = 'p'`,
  );
  return {
    tables,
    enums: new Set(enums.rows.map((r) => r.name)),
    uniques: new Set(uniques.rows.map((r) => r.name)),
    primaryKeys: new Map(keys.rows.map((r) => [r.name, r.columns])),
  };
}

/**
 * drizzle-kit stops to ask a person in three cases: something both added and removed (it may be a rename), and
 * a unique constraint added to a table that already has rows. A deploy has nobody to answer, so those are found
 * here first and handed to an operator.
 */
async function refuseQuestions(client: PoolClient, code: ReturnType<typeof codeSchema>, db: Awaited<ReturnType<typeof databaseSchema>>) {
  const reasons: string[] = [];
  const pair = (what: string, added: string[], removed: string[]) => {
    if (added.length && removed.length) {
      reasons.push(`${what} added (${added.join(", ")}) and removed (${removed.join(", ")}) at once: drizzle-kit asks whether that is a rename.`);
    }
  };
  pair(
    "Tables",
    [...code.tables.keys()].filter((t) => !db.tables.has(t)),
    [...db.tables.keys()].filter((t) => !code.tables.has(t)),
  );
  pair(
    "Enums",
    [...code.enums].filter((e) => !db.enums.has(e)),
    [...db.enums].filter((e) => !code.enums.has(e)),
  );
  for (const [name, table] of code.tables) {
    const existing = db.tables.get(name);
    if (!existing) continue;
    pair(
      `Columns of ${name}`,
      [...table.columns].filter((c) => !existing.has(c)),
      [...existing.keys()].filter((c) => !table.columns.has(c)),
    );
    const newUniques = [...table.uniques].filter((u) => !db.uniques.has(u));
    if (newUniques.length) {
      const { rows } = await client.query<{ any: boolean }>(`select exists (select 1 from "${name}") as any`);
      if (rows[0]?.any) reasons.push(`A unique constraint (${newUniques.join(", ")}) is added to ${name}, which has rows: drizzle-kit asks whether to empty the table.`);
    }
  }
  if (reasons.length) throw new NeedsOperator(reasons.join("\n"));
}

/** Sorts drizzle-kit's statements into what a deploy may apply, must skip, or must leave to an operator. */
function classify(statements: string[], db: Awaited<ReturnType<typeof databaseSchema>>): Step[] {
  const later = (from: number, test: RegExp) => statements.slice(from + 1).some((s) => test.test(s));
  const quoted = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // drizzle-kit reads a composite primary key's columns in another order than the code lists them and then
  // proposes to drop and re-add the very same key on every push. Those pairs are left alone.
  const sameKey = (name: string, columns: string) => db.primaryKeys.get(name) === columns.replace(/[\s"]/g, "");
  const keyAdded = (from: number, name: string) =>
    statements
      .slice(from + 1)
      .map((s) => new RegExp(`ADD CONSTRAINT "${quoted(name)}" PRIMARY KEY\\(([^)]*)\\)`, "i").exec(s)?.[1])
      .find((columns) => columns !== undefined);
  return statements.map((raw, i): Step => {
    const sql = raw.trim();
    const pkAdded = /^ALTER TABLE \S+ ADD CONSTRAINT "([^"]+)" PRIMARY KEY\(([^)]*)\)/i.exec(sql);
    if (pkAdded && sameKey(pkAdded[1]!, pkAdded[2]!)) return { sql, kind: "same" };
    const pkDropped = /^ALTER TABLE \S+ DROP CONSTRAINT "([^"]+)"/i.exec(sql);
    if (pkDropped && db.primaryKeys.has(pkDropped[1]!)) {
      const columns = keyAdded(i, pkDropped[1]!);
      if (columns !== undefined && sameKey(pkDropped[1]!, columns)) return { sql, kind: "same" };
    }
    if (/^ALTER TYPE \S+ ADD VALUE /i.test(sql)) return { sql, kind: "enum-value" };
    if (/^CREATE TYPE /i.test(sql) || /^CREATE TABLE /i.test(sql)) return { sql, kind: "apply" };
    if (/^CREATE (UNIQUE )?INDEX (?!CONCURRENTLY)/i.test(sql)) return { sql, kind: "apply" };
    if (/^ALTER TABLE \S+ ADD CONSTRAINT "[^"]+" (FOREIGN KEY|UNIQUE|CHECK|PRIMARY KEY)/i.test(sql)) return { sql, kind: "apply" };
    if (/^ALTER TABLE \S+ ALTER COLUMN "[^"]+" (DROP NOT NULL|SET DEFAULT )/i.test(sql)) return { sql, kind: "apply" };
    const added = /^ALTER TABLE \S+ ADD COLUMN "[^"]+" (.*)$/i.exec(sql);
    if (added) {
      const rest = added[1]!;
      if (/NOT NULL/i.test(rest) && !/ DEFAULT |GENERATED /i.test(rest)) {
        return { sql, kind: "stop", why: "a required column without a default: the running app's inserts would fail until the new code is live" };
      }
      return { sql, kind: "apply" };
    }
    const droppedColumn = /^ALTER TABLE (\S+) DROP COLUMN "([^"]+)"/i.exec(sql);
    if (droppedColumn) {
      const column = db.tables.get(bare(droppedColumn[1]!))?.get(droppedColumn[2]!);
      if (column?.is_nullable === "NO" && column.column_default === null) {
        return { sql, kind: "stop", why: "the column is required and has no default, so keeping it would break the new code's inserts" };
      }
      return { sql, kind: "skip", why: "the code no longer has this column" };
    }
    if (/^DROP TABLE /i.test(sql)) return { sql, kind: "skip", why: "the code no longer has this table" };
    const rls = /^ALTER TABLE (\S+) DISABLE ROW LEVEL SECURITY;?$/i.exec(sql);
    if (rls && later(i, new RegExp(`^DROP TABLE ${quoted(rls[1]!)} `, "i"))) return { sql, kind: "skip", why: "part of dropping the table" };
    if (/^DROP TYPE /i.test(sql)) return { sql, kind: "skip", why: "the code no longer has this enum" };
    const droppedIndex = /^DROP INDEX (?:"[^"]+"\.)?"([^"]+)"/i.exec(sql);
    if (droppedIndex) {
      const name = quoted(droppedIndex[1]!);
      return later(i, new RegExp(`^CREATE (UNIQUE )?INDEX "${name}"`, "i"))
        ? { sql, kind: "apply", why: "replaced by a new definition below" }
        : { sql, kind: "skip", why: "the code no longer has this index" };
    }
    const droppedConstraint = /^ALTER TABLE \S+ DROP CONSTRAINT "([^"]+)"/i.exec(sql);
    if (droppedConstraint) {
      const name = quoted(droppedConstraint[1]!);
      return later(i, new RegExp(`ADD CONSTRAINT "${name}"`, "i"))
        ? { sql, kind: "apply", why: "replaced by a new definition below" }
        : { sql, kind: "skip", why: "the code no longer has this constraint" };
    }
    if (/^truncate /i.test(sql)) return { sql, kind: "stop", why: "drizzle-kit would empty this table" };
    return { sql, kind: "stop", why: "not an additive change" };
  });
}

async function backup(client: PoolClient) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.join(backupRoot, stamp);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { rows: tables } = await client.query<{ name: string }>(
    "select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name",
  );
  let total = 0;
  for (const { name } of tables) {
    const { rows } = await client.query(`select * from "${name}"`);
    total += rows.length;
    await pipeline(Readable.from([JSON.stringify(rows)]), createGzip(), createWriteStream(path.join(dir, `${name}.json.gz`), { mode: 0o600 }));
  }
  say(`Backed up ${tables.length} tables (${total} rows) to ${dir}.`);
  const kept = readdirSync(backupRoot).filter((d) => /^\d{4}-\d\d-\d\dT/.test(d)).sort();
  for (const old of kept.slice(0, Math.max(0, kept.length - KEEP_BACKUPS))) rmSync(path.join(backupRoot, old), { recursive: true, force: true });
}

/** All or nothing, and never stuck behind the live app's locks for long. */
async function transaction(client: PoolClient, steps: Step[]) {
  if (steps.length === 0) return;
  await client.query("begin");
  try {
    await client.query("set local lock_timeout = '15s'");
    await client.query("set local statement_timeout = '5min'");
    for (const step of steps) await client.query(step.sql);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw new NeedsOperator(`The database refused a change, so that batch was undone: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function main() {
  say(`${environment} database at ${new URL(url!).hostname}${dryRun ? " (dry run)" : ""}.`);
  const client = await pool.connect();
  try {
    const code = codeSchema();
    const db = await databaseSchema(client);
    await refuseQuestions(client, code, db);

    const pushSchema = loadPushSchema();
    const executor = { execute: (query: string, params?: unknown[]) => pool.query(query, params) };
    const plan = await pushSchema(schema, executor as unknown as Parameters<typeof PushSchema>[1]);
    for (const warning of plan.warnings) say(`drizzle-kit: ${warning.replace(/\x1b\[[0-9;]*m/g, "")}`);
    const statements = plan.statementsToExecute.flatMap((s) => s.split("--> statement-breakpoint")).map((s) => s.trim()).filter(Boolean);
    const steps = classify(statements, db).filter((step) => step.kind !== "same");
    if (steps.length === 0) {
      say("The database already matches the code.");
      return;
    }
    const label: Record<Kind, string> = { same: "same ", "enum-value": "apply", apply: "apply", skip: "skip ", stop: "STOP " };
    for (const step of steps) say(`${label[step.kind]} ${step.sql.replace(/\s+/g, " ")}${step.why ? `  -- ${step.why}` : ""}`);

    const stops = steps.filter((s) => s.kind === "stop");
    if (stops.length) throw new NeedsOperator(`${stops.length} statement(s) above are not safe to run unattended.`);
    const enumValues = steps.filter((s) => s.kind === "enum-value");
    const rest = steps.filter((s) => s.kind === "apply");
    const skipped = steps.length - enumValues.length - rest.length;
    if (enumValues.length + rest.length === 0) {
      say(`Nothing to apply; ${skipped} drop(s) left for an operator.`);
      return;
    }
    if (dryRun) {
      say(`Dry run: would back up, then apply ${enumValues.length + rest.length} statement(s) and skip ${skipped}.`);
      return;
    }

    await backup(client);
    // A new enum value cannot be used in the transaction that adds it, so the values are committed first.
    await transaction(client, enumValues);
    await transaction(client, rest);
    say(`Applied ${enumValues.length + rest.length} statement(s)${skipped ? `; ${skipped} drop(s) left for an operator` : ""}.`);
  } finally {
    client.release();
  }
}

// drizzle-kit would wait for an answer that never comes if a question slipped past the checks above.
const watchdog = setTimeout(() => {
  say("drizzle-kit is still waiting after 3 minutes, probably on a question. Stopping.");
  process.exit(OPERATOR);
}, 180_000);

main()
  .catch((error: unknown) => {
    if (error instanceof NeedsOperator) {
      for (const line of error.message.split("\n")) say(line);
      process.exitCode = OPERATOR;
    } else {
      say(`Failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  })
  .finally(async () => {
    clearTimeout(watchdog);
    await pool.end();
  });
