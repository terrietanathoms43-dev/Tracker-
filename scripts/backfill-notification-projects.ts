/**
 * Back-fills notifications.project_id for rows written before the column existed (2026-12-18, the global
 * inbox): the href's /tasks/<id> or /goals/<id> names the project. New rows are stamped at dispatch, so
 * this only matters once per database.
 *
 *   tsx scripts/backfill-notification-projects.ts              fill the rows in DATABASE_URL
 *   tsx scripts/backfill-notification-projects.ts --dry-run    count what would change, touch nothing
 *
 * One transaction, idempotent: a row whose project_id is already set is skipped. Rows whose href names a
 * deleted task or goal stay NULL, which is what the filter's "No project" bucket shows. Reads DATABASE_URL
 * from .env.local like the app; run it against staging/prod with DATABASE_URL pointed there.
 */
import "./load-env";
import { Client } from "pg";

const dryRun = process.argv.includes("--dry-run");

const RESOLVE_SQL = `
  select n.id,
         coalesce(
           (select tk.project_id from tasks tk where rm.parts[1] = 'tasks' and tk.id = rm.parts[2]),
           (select g.project_id from goals g where rm.parts[1] = 'goals' and g.id = rm.parts[2])
         ) as project_id
    from notifications n,
         lateral (select regexp_match(n.href, '^/(tasks|goals)/([0-9a-fA-F-]+)') as parts) as rm
   where n.project_id is null and rm.parts is not null`;

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("begin");
    const { rows: resolved } = await client.query<{ id: string; project_id: string | null }>(RESOLVE_SQL);
    const fillable = resolved.filter((row) => row.project_id !== null).length;
    if (dryRun) {
      console.log(`dry-run: ${resolved.length} unbackfilled rows point at a task or goal; ${fillable} resolve to a project, ${resolved.length - fillable} stay "No project"`);
      await client.query("rollback");
      return;
    }
    const updated = await client.query(
      `update notifications n set project_id = resolved.project_id from (${RESOLVE_SQL}) resolved
        where n.id = resolved.id and resolved.project_id is not null`,
    );
    await client.query("commit");
    console.log(`backfill-notification-projects: stamped project_id on ${updated.rowCount} of ${resolved.length} resolvable rows`);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
