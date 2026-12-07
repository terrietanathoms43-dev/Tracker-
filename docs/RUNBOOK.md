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

`./deploy.sh` = `git pull --ff-only` → `npm ci` → `npm run build` → `pm2 startOrRestart` → `pm2 save`, for whichever branch its checkout is on: `main` restarts `tracker` from `ecosystem.config.js`, `staging` restarts `tracker-staging` from `ecosystem.staging.config.js`, anything else is refused. GitHub Actions runs it over SSH, and the two environments differ on purpose (2026-11-24):

- **Staging deploys itself.** Every push to `staging` that passes the quality checks is deployed (the `deploy` job in `.github/workflows/quality.yml`). A push that fails the checks is not deployed; a pull request only runs the checks.
- **Production is deployed by hand.** A push to `main` only runs the checks. After the release pull request merges, someone opens Actions → **Deploy production** → Run workflow, with the branch left on `main` (`.github/workflows/deploy-production.yml`): it runs the checks on `main` and then deploys the latest `main`. Anyone who can push can run it.

Either job asks the server for one word, `staging` or `production`, and the server's deploy gate (Staging, below) runs that checkout's `deploy.sh`, one deploy at a time. They need four secrets, `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` and `VPS_HOST_KEY`, as repository secrets or on the `production` and `staging` environments (`VPS_APP_DIR` is no longer read: the gate knows the directories). **To deploy again without a new commit** (a deploy that failed on the server's side, an app pm2 gave up restarting): run Deploy production again for production; for staging, open the last run of Trackwise quality checks on `staging` and choose Re-run all jobs. When the deploy step fails with exit 255 it is SSH itself and the step's output says which secret: "Permission denied" is `VPS_SSH_KEY`, "Host key verification failed" is `VPS_HOST_KEY`. Push the schema **before** the code that needs it: `npm run db:push` from a machine whose `.env.local` holds the production `DATABASE_URL` (`DATABASE_URL_DIRECT` for Neon). Once real data exists, schema changes are additive only.

**The 2026-11-03 release** (projects → goals → tasks, proposals) is the one exception: on a database still in the old shape run, in this order, `npm run db:backup` (every table to `backups/<stamp>/`), `npm run db:migrate-hierarchy` (one transaction, idempotent; prints every goal it moved) and then `npm run db:push`. The database this repo's `.env.local` pointed at was migrated on 2026-11-03; a database that already shows "Nothing to do" from the migration script needs only `db:push`.

**The 2026-11-07 release** (Deferred and Cancelled statuses, goals and their tasks moving together) needs, per environment, `npm run db:push` (two `task_status` values and two `task_activity_kind` values, additive) before the code is deployed. Until then production cannot hold a deferred or cancelled task. Pushed to the staging database on 2026-11-07.

**Task groups** (2026-11-11: tasks grouped together, docs/PLAN.md) need, per environment, `npm run db:push` **before** the code is deployed: one table (`task_groups`), one column (`tasks.group_id`, with its index and foreign key) and two `task_activity_kind` values (`grouped`, `ungrouped`), all additive. Every task list reads `tasks.group_id`, so the code without the push fails on every list. The branch was built and walked through against a local database; the staging database had not been pushed when it was written.

**Tasks made from comments** (2026-11-11: a comment and its task stay linked, docs/PLAN.md) need, per environment, `npm run db:push` **before** the code is deployed: one column (`tasks.source_comment_id`, with its index and its foreign key to `task_updates`), additive. The task page, every task list and every status change read it, so the code without the push fails on all of them. Built and walked through against a local database; the staging database had not been pushed when it was written.

**The 2026-11-24 release** (the task model: one block per task on the Activity widget, due-date changes that need a reason and an admin, Deferred no longer a status; docs/PLAN.md) needs, per environment and **before** the code is deployed: `npm run db:backup` on a database with real data, then `npm run db:push` (two columns, `tasks.closed_at` and `tasks.due_date_at_close`; one table, `task_due_changes`; five `task_activity_kind` values; all additive, and the `task_status` enum keeps its `deferred` value), then `npm run db:migrate-task-model` (`--dry-run` first: it runs every statement and rolls back, printing what it touched). The script opens every task still `deferred` again (In progress when it had been started, else Not started, with a history line that keeps the reason), makes a goal active again when it was achieved with such a task under it, and writes the closure snapshot on every closed task that lacks one. One transaction, idempotent, and safe under the old code, which reads a reopened task like any other and ignores the new columns. Every task list, the task page and every status change read the new columns, so the code without the push fails on all of them; without the script a deferred task is drawn as Not started and closed tasks fall back to their completion time. Pushed to the dev/staging database on 2026-11-24 (it held no deferred task; one closed task there still lacks its snapshot until the script is run without `--dry-run`).

**The goals' "Everything completed" tasks** (2026-11-09: the client's review brought them back, so the 2026-11-07 step that deleted them, `db:remove-closers`, is gone and must not be run anywhere). After the code is deployed, run `npm run db:backfill-closers` once per environment (`--dry-run` first prints, per workspace, how many open goals lack one): it gives every goal that is not completed and has no closer its "Everything completed" task, assigned to the goal's owner. It is idempotent, and `delete from tasks where goal_closer` undoes it. Production never had its closers removed, so there it only covers goals that somehow lack one; the staging database lost them on 2026-11-07 and needs the run. A completed goal is left alone: it gets its closer when it is reopened.

## Staging

**Group status sections** require `task_groups.list_status` before the feature deploys. Back up the target database and run `npm run db:push` from the approved release schema that includes the target branch's existing changes. For a staging preflight before the PR merges, the exact additive change is `ALTER TABLE public.task_groups ADD COLUMN IF NOT EXISTS list_status jsonb;`. Existing groups appear under **Groups · No status** until their members match and someone chooses **Match status to tasks**. No backfill is required.

Staging is the `staging` branch running as a second copy of the app on the same VPS, on its own database, so a change is used by a person before it reaches production. Work reaches production this way: a `feature/<name>` branch off `staging` → a reviewed pull request into `staging` (squash-merged; the push deploys staging) → the author and the owner try it on staging → a release pull request `staging` → `main` (merged with a merge commit, never squashed, so the two branches don't drift; then Deploy production is run from the Actions tab). A hotfix branches off `main`, merges into `main` by pull request, and `main` is then merged back into `staging` so the next release keeps the fix. Both branches are protected: changes arrive only by pull request with the quality checks green.

Setting it up once, on the VPS as the app user (`<repo>` is the remote the production checkout pulls from: `git -C <production dir> remote get-url origin`):

1. `git clone -b staging <repo> tracker-staging` next to the production directory, then `cd tracker-staging`.
2. `.env.local`: copy production's and change what must differ. `BETTER_AUTH_URL` is the staging address (`https://staging.<domain>`); `DATABASE_URL` and `DATABASE_URL_DIRECT` point at the staging database (on Neon, a branch of the production database made in the Neon console: staging starts with production-shaped data and can be reset from it at any time); add `https://staging.<domain>/api/auth/callback/google` to the Google OAuth client's authorised redirect URIs. Leave `TEST_MODE_SECRET` out: staging is a production build, so `/api/test-login` answers 404 and the walkthrough personas do not exist there; people sign in with their real accounts, by Google or magic link.
3. `npm ci && npm run db:push && npm run build`, then `pm2 start ecosystem.staging.config.js && pm2 save`. The app listens on 3016.
4. Reverse proxy: a server block for `staging.<domain>` (DNS record first) proxying to `127.0.0.1:3016`, with a certificate like production's.
5. The deploy gate and its key (2026-11-24). GitHub's key must not be a shell on the server, so it is tied to one script that lives **outside** both checkouts (a push cannot change which directories the key may touch):
   - `<www>/trackwise-deploy.sh`, mode 755, is the gate. It reads the one word the key's holder sent (`$SSH_ORIGINAL_COMMAND`): `production` or `staging` picks the checkout, `check` prints the tool versions and what each checkout is on and changes nothing, anything else is refused. Before a deploy it loads nvm (a non-interactive SSH session stops reading `~/.bashrc` before the line that does, so `npm` and `pm2` would not be found) and then runs `flock -w 1200 <www>/.trackwise-deploy.lock bash <checkout>/deploy.sh`, so two deploys never build at once on a small server; the second waits for the first. `deploy.sh` is handed to `bash` rather than executed, so it runs whether or not the file is marked executable: on 2026-11-25 a commit made on Windows dropped that mark (mode 100755 → 100644), and every deploy after it failed with "Permission denied" before it could pull the commit that put the mark back. Keep `deploy.sh` at 100755 anyway (`git update-index --chmod=+x deploy.sh` restores it), so it also runs by hand.
   - A key pair made for this alone (`ssh-keygen -t ed25519 -N "" -C trackwise-github-deploy -f trackwise-deploy`). The public half goes in the app user's `~/.ssh/authorized_keys` as one line, `restrict,command="<www>/trackwise-deploy.sh" ssh-ed25519 AAAA… trackwise-github-deploy`; the private half is the `VPS_SSH_KEY` secret and is kept nowhere else that people can reach.
   - Try it before GitHub does: `ssh -i trackwise-deploy <user>@<server> check` answers with both checkouts, and any other command is refused.
6. GitHub: Settings → Secrets and variables → Actions → `VPS_HOST` (the server's address), `VPS_USER` (the app user), `VPS_SSH_KEY` (the private key above, the whole file including its first and last lines) and `VPS_HOST_KEY` (the server's line as `ssh-keyscan -t ed25519 <server>` prints it: address, key type, key). The deploy job runs in the environment named `production` or `staging`, where an environment's secret wins over the repository secret of the same name and `production` may require a reviewer before its deploy runs. Settings → Branches: protect `main` and `staging` (a pull request with one approving review, the `Trackwise quality checks` check required, the branch up to date before merging).

From then on a merge into `staging` deploys itself, and production is one click on Deploy production. To replace the key, add the new public half as a second `restrict,command=…` line, change the secret, run the workflow once, then delete the old line. A schema change is applied to staging with `npm run db:push` **in the staging directory** (its `.env.local` names the staging database) before the pull request is tried there, and to production the same way in the production directory right before the release pull request merges.

## Database

- Schema is `db/schema.ts`; no migrations folder.
- Connections: one pm2 process with a pool of 10 (`db/index.ts`). On Neon, use the pooled URL in the app and keep the pool small; `too many connections` means the pooler's limit, not Postgres's.
- Access: the VPS's Postgres must accept the app's connection (local socket or `pg_hba.conf`); Neon needs `?sslmode=require`.

### Dev, staging and production

Three databases, one per environment, never shared and never pointed at from another environment's `.env.local`:

| Environment | Code | Database | Who writes to it |
| --- | --- | --- | --- |
| Production | `main`, the VPS production checkout | the production database, named only in that checkout's `.env.local` | real people; `db:push` right before a release merges |
| Staging | `staging`, the VPS staging checkout | its own database, named only in that checkout's `.env.local` | people trying a release; `db:push` when a pull request is tried there |
| Dev | a feature branch on a developer's machine | that developer's own database (`DATABASE_URL` in their `.env.local`); the `.test` personas live only here | the developer, the walkthroughs, `db:push` while building |

**Schema moves with the code, downstream to upstream:** `npm run db:push` against dev while a change is built, against staging (in the staging directory) when its pull request is tried there, against production (in the production directory) right before the release pull request merges. Once a database holds real data a change is additive only, and production gets a dump first (below).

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

`npm run typecheck && npm run lint && npm run test:unit && npm run build`, then `npm run test:walk` against a dev server with seeded personas, then the change tried on staging by a person. A release is the release pull request `staging` → `main` merging, then Deploy production run from the Actions tab, which runs `./deploy.sh` in the production checkout.
