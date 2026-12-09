/**
 * Copies each workspace's status rows (`task_statuses.project_id = ''`, the default catalog) into every one of
 * its projects (docs/PLAN.md, per-project status catalogs). One transaction, idempotent: a project that already
 * has a row for a key keeps it (`on conflict do nothing` on the org+project+key unique index). Projects made
 * after this runs copy the workspace catalog at creation, so this only back-fills what exists today.
 *
 *   npm run db:migrate-project-statuses              apply to DATABASE_URL
 *   npm run db:migrate-project-statuses -- --dry-run say what it would touch, then roll back
 *
 * Additive and safe to run before the new code is deployed: the old code reads only the `''` rows, which stay.
 * Needs `npm run db:push` first (the `project_id` column); the script says so if it is missing.
 * Reads DATABASE_URL from .env.local.
 */
import "./load-env";
import { Client } from "pg";

const dryRun = process.argv.includes("--dry-run");
const log = (line: string) => console.log(`migrate-project-statuses: ${line}`);

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("begin");

    const { rows: columns } = await client.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'task_statuses' and column_name = 'project_id'`,
    );
    if (columns.length === 0) {
      log("task_statuses.project_id is missing — run `npm run db:push` first, then this.");
      await client.query("rollback");
      return;
    }

    // Every workspace row, once per project of the same workspace. A project's own rows for a key win.
    const { rowCount } = await client.query(
      `insert into task_statuses (id, org_id, project_id, key, label, icon, tone, closed, block_mark, position, archived_at, updated_by, created_at, updated_at)
       select gen_random_uuid()::text, s.org_id, p.id, s.key, s.label, s.icon, s.tone, s.closed, s.block_mark, s.position, s.archived_at, s.updated_by, now(), now()
         from task_statuses s
         join projects p on p.org_id = s.org_id
        where s.project_id = ''
        on conflict (org_id, project_id, key) do nothing`,
    );
    const { rows: projects } = await client.query<{ n: number }>(`select count(*)::int as n from projects`);
    const { rows: catalogs } = await client.query<{ n: number }>(`select count(distinct project_id) filter (where project_id <> '')::int as n from task_statuses`);
    log(`${rowCount} status rows copied into ${projects[0].n} projects (${catalogs[0].n} project catalogs now hold rows).`);

    if (dryRun) {
      await client.query("rollback");
      log("dry run — rolled back.");
    } else {
      await client.query("commit");
      log("done.");
    }
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
