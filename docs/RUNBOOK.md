# Trackwise — Operations

The app runs on the team VPS under pm2, behind the reverse proxy, as two checkouts of this repository: **production** from `main` on port 3015 (pm2 app `tracker`) and **staging** from `staging` on port 3016 (`tracker-staging`; the Staging section below). Each has its own `.env.local` and its own database: PostgreSQL 16, either the VPS's own or a managed Neon database. This file is for whoever is on duty.

## Weekly (10 minutes)

1. `pm2 status` shows `tracker` and `tracker-staging` online with sane restart counts; the `Trackwise quality checks` run in GitHub Actions on the latest `main` is green.
2. Sign in to production, open Home as a leader, open one task, add a progress update, check the notification arrives. Use a real account; there are no test personas in production.
3. Check the backup directory has last night's dump (below).
4. `pm2 logs tracker --lines 200 | grep '"level":"error"'` (every log line is JSON from `lib/log.ts`).

## Environment

`.env.local` on the server, never in git. The full list with explanations is in `.env.example`. `ANTHROPIC_API_KEY` is optional: with it, "From a meeting" (`/capture`) sends pasted transcripts to the model and each draft costs money (one request per draft, six per person per ten minutes; `grep capture.drafted` in the logs shows the token counts); without it the page says it is not switched on. Rotate `BETTER_AUTH_SECRET` only with a planned sign-out of everyone. Never set `TEST_MODE_SECRET` in production; a production build answers 404 on `/api/test-login` regardless.

## Releases

GitHub Actions runs the usual checks and passes their exact commit SHA to the restricted VPS gate. Staging deploys after a push to `staging`. Production deploys after a push to `main` once that environment has been prepared for releases. **Deploy production** also supports manual dispatch on `main`. Pull requests run checks without deploying.

The live application runs from an isolated build. The gate fetches the target branch, skips a SHA that is no longer its tip, and builds in a new directory under `/var/www/trackwise-releases/<environment>/releases`. One server lock serializes both environments so they do not compete for build resources. PM2 starts replacement workers from the candidate directory while the previous cluster is still serving. The gate checks the release, DB and static assets through the application and verifies every PM2 worker before it saves the deployment.

Each environment normally keeps **two builds**. `current` is the live release and `previous` is the rollback copy. A third directory can exist while a build runs. Failed builds are removed, and cleanup skips releases referenced by PM2 workers. `shared` holds the environment link, build-time Server Actions key, logs, worker setting, and retained static assets. The original checkouts remain source and recovery directories.

- **Inspect.** `readlink /var/www/trackwise-releases/staging/current` shows the release ID. The release's `.commit` file contains its exact SHA. Check `https://tracker-staging.squaremaxtech.com/api/health` and `pm2 list`. Logs are in each environment's `shared/logs`, including `deploy.log`.
- **Retry.** Re-run the staging workflow for the current tip, or dispatch **Deploy production** on `main`. Failed activation reports a failed job even if the previous release was restored.
- **Roll back.** Dispatch **Roll back production** on `main`. Leave the release blank for the prior build. A successful rollback holds the branch tip it replaced, so a queued job for that commit cannot undo the rollback. The next approved push can deploy. From the VPS operator shell, run `SSH_ORIGINAL_COMMAND="rollback staging" bash /var/www/trackwise-deploy.sh`. Both paths use the same lock and health checks.
- **Database changes.** Every deploy brings its environment's database up to `db/schema.ts` before it builds (`scripts/deploy/schema.ts`, run by `deploy.sh`; its `[schema]` lines are in the job log and `deploy.log`). It asks drizzle-kit what `db:push` would run and sorts each statement:
  - **Additive** (new tables, enum values, indexes, constraints, nullable columns, required columns with a default, a dropped NOT NULL or a new default): backed up first (every table as gzipped JSON under `shared/schema-backups/<stamp>/`, the last ten kept), then applied, enum values in one transaction and the rest in another, so a refused change leaves nothing half done.
  - **Drops** (a table, column, index, constraint or enum the code no longer has): skipped and listed, every deploy, until an operator drops them by hand after the older release is retired. The old columns stay harmless, except a required column without a default, which would break the new code's inserts and so stops the deploy instead.
  - **Anything else** (renames, type changes, a new NOT NULL on old rows, a removed enum value, a unique constraint added to a table with rows, anything drizzle-kit would truncate for or ask a person about): nothing is applied and the deploy stops before the build, with the live app untouched. An operator backs that database up (`npm run db:backup`, or `npm run db:copy -- --from=<env> --dump-only`), runs `npm run db:push` against it from a checkout of the release, then re-runs the deploy.

  `npm run db:auto -- --dry-run` prints the same plan for the database in your `.env.local` without changing anything. A plain push or rollback with no schema change prints "already matches". Rolling back the code leaves the schema as applied, which the old code ignores because only additive changes are applied unattended.

The first fork-to-cluster conversion can briefly interrupt traffic. Later cluster reloads are rolling, and PM2 may fall back to a restart if old workers fail to drain. During verification, check continuous requests, signed-in navigation, Server Actions, and tabs opened before the deploy. Workers share retained assets at the app's asset URL, and Next.js uses a versioned build and an environment-specific action key. The app's request rate limits are currently per process and its database pool allows up to ten connections per worker. Check those limits and VPS headroom with the planned worker count.

**The 2026-11-03 release** (projects → goals → tasks, proposals) is the one exception: on a database still in the old shape run, in this order, `npm run db:backup` (every table to `backups/<stamp>/`), `npm run db:migrate-hierarchy` (one transaction, idempotent; prints every goal it moved) and then `npm run db:push`. The database this repo's `.env.local` pointed at was migrated on 2026-11-03; a database that already shows "Nothing to do" from the migration script needs only `db:push`.

**The 2026-11-07 release** (Deferred and Cancelled statuses, goals and their tasks moving together) needs, per environment, `npm run db:push` (two `task_status` values and two `task_activity_kind` values, additive) before the code is deployed. Until then production cannot hold a deferred or cancelled task. Pushed to the staging database on 2026-11-07.

**Task groups** (2026-11-11: tasks grouped together, docs/PLAN.md) need, per environment, `npm run db:push` **before** the code is deployed: one table (`task_groups`), one column (`tasks.group_id`, with its index and foreign key) and two `task_activity_kind` values (`grouped`, `ungrouped`), all additive. Every task list reads `tasks.group_id`, so the code without the push fails on every list. The branch was built and walked through against a local database; the staging database had not been pushed when it was written.

**Tasks made from comments** (2026-11-11: a comment and its task stay linked, docs/PLAN.md) need, per environment, `npm run db:push` **before** the code is deployed: one column (`tasks.source_comment_id`, with its index and its foreign key to `task_updates`), additive. The task page, every task list and every status change read it, so the code without the push fails on all of them. Built and walked through against a local database; the staging database had not been pushed when it was written.

**The 2026-11-24 release** (the task model: one block per task on the Activity widget, due-date changes that need a reason and an admin, Deferred no longer a status; docs/PLAN.md) needs, per environment and **before** the code is deployed: `npm run db:backup` on a database with real data, then `npm run db:push` (two columns, `tasks.closed_at` and `tasks.due_date_at_close`; one table, `task_due_changes`; five `task_activity_kind` values; all additive, and the `task_status` enum keeps its `deferred` value), then `npm run db:migrate-task-model` (`--dry-run` first: it runs every statement and rolls back, printing what it touched). The script opens every task still `deferred` again (In progress when it had been started, else Not started, with a history line that keeps the reason), makes a goal active again when it was achieved with such a task under it, and writes the closure snapshot on every closed task that lacks one. One transaction, idempotent, and safe under the old code, which reads a reopened task like any other and ignores the new columns. Every task list, the task page and every status change read the new columns, so the code without the push fails on all of them; without the script a deferred task is drawn as Not started and closed tasks fall back to their completion time. Pushed to the dev/staging database on 2026-11-24 (it held no deferred task; one closed task there still lacks its snapshot until the script is run without `--dry-run`).

**The goals' "Everything completed" tasks** (2026-11-09: the client's review brought them back, so the 2026-11-07 step that deleted them, `db:remove-closers`, is gone and must not be run anywhere). After the code is deployed, run `npm run db:backfill-closers` once per environment (`--dry-run` first prints, per workspace, how many open goals lack one): it gives every goal that is not completed and has no closer its "Everything completed" task, assigned to the goal's owner. It is idempotent, and `delete from tasks where goal_closer` undoes it. Production never had its closers removed, so there it only covers goals that somehow lack one; the staging database lost them on 2026-11-07 and needs the run. A completed goal is left alone: it gets its closer when it is reopened.

## Staging

**Group status sections** require `task_groups.list_status` before the feature deploys. Back up the target database and run `npm run db:push` from the approved release schema that includes the target branch's existing changes. For a staging preflight before the PR merges, the exact additive change is `ALTER TABLE public.task_groups ADD COLUMN IF NOT EXISTS list_status jsonb;`. Existing groups appear under **Groups · No status** until their members match and someone chooses **Match status to tasks**. No backfill is required.

Staging follows `staging`, uses `tracker-staging` on port 3016, and has its own database. Production follows `main`, uses `tracker` on port 3015, and has a separate database. The existing Nginx hostnames and routes stay in service.

### One-time VPS conversion

1. Keep the original PM2 configuration, checkouts and environment files available for recovery. Verify `pm2 list`, the PM2 startup unit, `df -h /var/www`, and `free -h`. Allow space for both retained builds and one extra build in progress. Production conversion requires separate approval.
2. As the existing app user, fetch the reviewed deployment change into the staging checkout. Export the reviewed commit's setup files to a temporary directory. This works before the feature merges.

   ```bash
   cd /var/www/Tracker-staging
   git fetch --no-tags origin feature/release-deployments
   reviewed=<reviewed-full-sha>
   setup_dir=$(mktemp -d)
   git archive "$reviewed" scripts/deploy | tar -x -C "$setup_dir"
   flock -w 1200 /var/www/.trackwise-deploy.lock bash "$setup_dir/scripts/deploy/prepare-vps.sh" staging 2
   SSH_ORIGINAL_COMMAND=check bash /var/www/trackwise-deploy.sh
   ```

   Replace the placeholder with the reviewed SHA. The setup script backs up the installed gate and fork configs, links the staging environment, and writes a protected action key. It leaves production on the legacy path. Adjust the worker count if the VPS measurements warrant it. The existing SSH key and Actions secrets still apply. The forced command remains `/var/www/trackwise-deploy.sh`.
3. Squash-merge the feature PR into staging. Watch the Actions job and confirm the exact SHA in the release's `.commit` file. Check that `/api/health` is healthy through Nginx and that both cluster workers serve the intended build.
4. Deploy a second staging build before testing rollback. Under continuous HTTP probes, record HTTP failures and latency during reload, then test rollback, a failed build, failed readiness, and an older queued request. Check an already open session with a read and a permitted write. Test a reboot recovery in an authorized window. Existing tabs can need a refresh when crossing build versions.
5. After staging verification and separate production approval, use the same setup command with `production` and the intended worker count. Confirm the GitHub **production** environment allows the intended automatic trigger after the approved merge. The deploy applies additive schema changes itself (Releases, above); check the plan with `npm run db:auto -- --dry-run` against production before merging a release that changes `db/schema.ts`.

If the first conversion fails, the gate attempts to restore the original fork from its saved PM2 config. If that recovery fails, inspect the deployment log and `shared/activation` before retrying. The gate uses that journal to resume recovery. An operator can also restore the fork under the server lock by removing only the affected PM2 app, running `pm2 start` with its saved fork config from the original checkout directory, and running `pm2 save` after checking its port. Keep the original checkout until the new rollout and rollback are proven.

## Database

- Schema is `db/schema.ts`; no migrations folder.
- Connections: one pm2 process with a pool of 10 (`db/index.ts`). On Neon, use the pooled URL in the app and keep the pool small; `too many connections` means the pooler's limit, not Postgres's.
- Access: the VPS's Postgres must accept the app's connection (local socket or `pg_hba.conf`); Neon needs `?sslmode=require`.

### Dev, staging and production

Three databases, one per environment, never shared and never pointed at from another environment's `.env.local`:

| Environment | Code | Database | Who writes to it |
| --- | --- | --- | --- |
| Production | `main`, the VPS production checkout | the production database, named only in that checkout's `.env.local` | real people; the deploy's additive schema step |
| Staging | `staging`, the VPS staging checkout | its own database, named only in that checkout's `.env.local` | people trying a release; the deploy's additive schema step |
| Dev | a feature branch on a developer's machine | that developer's own database (`DATABASE_URL` in their `.env.local`); the `.test` personas live only here | the developer, the walkthroughs, `db:push` while building |

**Schema moves with the code, downstream to upstream:** `npm run db:push` against dev while a change is built; staging and production get it from their deploy, which applies additive changes after a backup and stops for anything else (Releases, above). Once a database holds real data a change is additive only; a rename or a type change is done by an operator, with a dump first (below).

**Data moves the other way only, production → staging → dev**, with `npm run db:copy` (`scripts/db-copy.ts`): `pg_dump` of the source's `public` schema into `backups/` and `pg_restore` into the target in one transaction, then a row count of every table compared. A name is a URL in `.env.local`: `--from=prod` reads `PROD_DATABASE_URL`, `--to=dev` reads `DEV_DATABASE_URL`, `local` is `DATABASE_URL` itself (the `_DIRECT` variant wins when set; Neon's pooler cannot serve a dump). A target that already has tables needs `--replace`; production is refused as a target, whatever it is called. The tools come from PATH, `PG_BIN`, or pgAdmin's runtime folder (it ships `pg_dump` and `pg_restore`); their major version must be at least the source server's. So:

- Refresh your dev database from production: `npm run db:copy -- --from=prod --to=local --replace`, then `npm run test:seed` to put the personas back.
- Reset staging before a release is tried: `npm run db:copy -- --from=prod --to=staging --replace` from a machine whose `.env.local` has both URLs (on Neon, a staging *branch* of production can instead be reset from its parent in the console in one click).
- A restorable backup of production: `npm run db:copy -- --from=prod --dump-only` (`db:backup` writes the same tables as JSON, for reading by hand).

A copy brings sessions along, so people signed in to production are also signed in to the copy while the two share `BETTER_AUTH_SECRET`. What differs per environment besides the database: `BETTER_AUTH_URL` (and the matching Google redirect URI), `TEST_MODE_SECRET` (dev only), SMTP and `ANTHROPIC_API_KEY` as wanted.

### Backups

VPS Postgres, nightly cron as the postgres user:

```cron
15 3 * * * pg_dump -Fc trackwise > /var/backups/trackwise/trackwise-$(date +\%F).dump && find /var/backups/trackwise -name '*.dump' -mtime +21 -delete
```

Sync the directory off the box (rclone to object storage or Drive). Neon keeps point-in-time history on paid plans; on the free tier run the same `pg_dump` against the direct URL (or `npm run db:copy -- --from=prod --dump-only` from any machine with the client tools). Restore test once a quarter on a disposable database: `npm run db:copy -- --from=prod --to=<that database>` is exactly that test.

### Optional database changes from GitHub

Since deploys apply additive changes themselves (Releases, above), this is only for a change that must land ahead of its code. Use **Actions → Apply database schema → Run workflow** from the default branch. Choose staging or production and enter the SQL filename, for example `2026-12-07-add-task-field.sql`. The workflow shows the target commit and exact SQL in its run summary. A reviewer receives a GitHub notification and can select **Review deployments → Approve and deploy** or **Reject**. Rejection stops before the database job starts. The run fails if the target branch moves between review and execution. Start a new run to review its new tip.

1. Put the additive SQL in `db/changes/<filename>.sql` and merge it to the target branch in a schema-only PR. Keep the matching Drizzle schema and app change in the subsequent app PR. Apply the SQL in staging before merging the app PR there, then test the app.
2. Promote the same SQL file to main and apply it to production before merging the application change. App-only releases require no schema run. The workflow accepts nullable columns without defaults, enum additions, simple tables and simple indexes. Each statement goes on one line and names its table or enum in `public`. Ask an operator to handle other changes, including constraints, renames and data backfills. Applied filenames are immutable.
3. Every actual apply saves a private PostgreSQL dump under `/var/www/trackwise-schema/backups/<environment>` and checks that its archive listing is readable. A failed backup stops the run. Keep the dumps in private backup storage under the team's retention policy. SQL and its recorded checksum commit together. A repeat of the same change is a no-op. PM2 rollback leaves the database schema as applied.

#### Set up schema approvals once

Create GitHub environments `schema-staging` and `schema-production`. Require an operator as reviewer and allow only the default branch to deploy to each. Store each environment's own `SCHEMA_VPS_SSH_KEY` there. The existing VPS host, user and host key settings still apply.

As the VPS app user, install `scripts/schema-apply/{gate.sh,apply.mjs,validate.mjs}` from the reviewed commit into `/var/www/trackwise-schema` with access limited to that user. Create a dedicated SSH key per target. Add its public key to the app user's authorized keys with `restrict,command="bash /var/www/trackwise-schema/gate.sh staging"` for staging or the corresponding command ending in `production`. Use PostgreSQL client tools compatible with the database and configure the direct connection in each checkout's existing environment. The gate shares the application deployment lock.

## Incidents

| Symptom | First checks | Then |
| --- | --- | --- |
| Site down | `pm2 status`, `pm2 logs tracker`, the reverse proxy's upstream | `pm2 restart tracker`; if it hot-loops, a bad `.env.local` or a failed build |
| Deploy fails | the output of `deploy.sh`; the GitHub Actions run on the same commit | Fix forward on `main`; never change the database to make a build pass |
| "Something went wrong" toasts | logs for `action.failed` | The `error` field names the cause; most are database connectivity |
| Everyone signed out | `BETTER_AUTH_SECRET` or `BETTER_AUTH_URL` changed | Restore the previous values |
| Tasks "missing" | The active workspace (switcher), the Show closed toggle, filters in the URL | Nothing is deleted by the app except whole workspaces by an admin |
| Sign-in email not arriving | SMTP variables, provider's sending limits, spam folder | Logs show `mail.sent` / `mail.skipped` per message |
| Google sign-in error | The OAuth client's authorised redirect URI must be `https://<domain>/api/auth/callback/google` | `BETTER_AUTH_URL` must match the domain users visit |
| Unauthorised access suspected | Settings → Workspace → change the member's role or remove them | Rotate `BETTER_AUTH_SECRET`; review `task_activity` and `request_decisions` for what changed |

## Roles

`admin` (everything + members/settings) · `leader` (manage projects/goals, assign and edit any task, approve, decide requests) · `member` (own tasks, progress on any task, requests) · `stakeholder` (own requests only). Enforced in `lib/permissions.ts`; the UI only hides what a role cannot use.

## Before any release

Run `npm run typecheck && npm run lint && npm run test:unit && npm run build`, then check the change in the signed-in dev app and on staging. Once production is prepared for releases, a release PR from staging into main triggers production deployment automatically.
