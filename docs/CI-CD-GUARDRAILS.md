# CI/CD merge guardrails

Technical setup and verification guide. This is not the deployment policy; the policy owner maintains that separately.

## What is enforced

GitHub must reject direct and non-fast-forward pushes to main, branch deletion, and merges without a pull request, independent approval of the latest changes, resolved review conversations, and passing checks against the current base. No administrator, app, bot or other actor belongs on the bypass list. Repository administrators can still change the ruleset itself; restrict administration access and review any ruleset changes.

The quality workflow tests the synthetic PR merge (typecheck, lint, unit tests, build) and rejects newly introduced conflict markers using git diff --check. GitHub itself blocks unresolved merge conflicts; the pull_request workflow will not run on a conflicted PR. The check is not a proof that a manually resolved conflict preserved intended behavior: review the affected code and staging results. Production also fails its quality job before deploying on a force-push event. This reactive workflow cannot undo or prevent a push, and is not a substitute for active GitHub rules. Normal production/staging triggers are unchanged.

## Install on TrackWise or a future project

1. Repository owner: Settings > Rules > Rulesets. For TrackWise, the old Protect ruleset was disabled and had no target. Create or edit a branch ruleset, set enforcement Active, target refs/heads/main, leave bypass empty, select Block force pushes, Restrict deletions and Require a pull request before merging. Require one approving review, dismiss stale approvals, require approval of the most recent reviewable push by another person, and require conversation resolution. Do not enable a bypass or disable protection to resolve conflicts.
2. Run the updated quality workflow on a PR and confirm the unique job name TrackWise merge quality appears. Require this check, restrict its source to GitHub Actions, and enable Require branches to be up to date before merging. Do not require an absent or skipped deployment job. The rule can be activated in two stages (first push/PR restrictions, then the required check after it has reported) to avoid blocking the bootstrap PR.
3. Alternatively import .github/rulesets/protect-main.json under New ruleset > Import a ruleset after the check has reported; inspect the target, enforcement, no bypasses and GitHub Actions source before saving. Avoid adding duplicate active rulesets with inconsistent requirements. The JSON is a template, not automatic enforcement.
4. For a future project, adapt branch names, check name, language/tool commands and build-only environment placeholders in quality.yml. Retain PR-triggered checks, read-only token permissions, no path filters for required checks, unique job names, and no deployment on PR events. Copy the ruleset JSON and update its check context to the actual job name; verify the source application. Never put an admin token in ordinary CI to manage its own protections. Protect production environment access separately.

## Resolve conflicts safely

- Branch from main. Work through a PR into staging, test there, then open a PR from the same feature branch into main. Never merge shared staging into a feature branch intended for main; if staging has a conflict, use a separate staging-only integration branch and keep it out of main.
- For main conflicts: on the feature branch, fetch origin, merge origin/main (or rebase locally if appropriate), inspect each conflict, edit the files to preserve the intended changes from both sides, stage and commit the resolution, and push the feature branch. Never resolve by overwriting main or blindly accepting one entire side. If intent is unclear, ask the affected code owners.
- Re-run the checks and obtain a fresh independent review. No direct push, force-push, admin bypass or disabled CI is a conflict-resolution strategy.

## Acceptance checks (owner + reviewer)

- Confirm GitHub shows the active ruleset targeting main and an empty bypass list. Check the required status source and strict up-to-date option.
- On a disposable repository or branch with the equivalent ruleset, demonstrate that direct pushes, forced updates and branch deletion are rejected, including for an admin without bypass. Do not test destructive updates against production main.
- Open two harmless PRs with conflicting edits in the test repository. Confirm the second cannot merge until conflict resolution, fresh passing checks and approval. Add a leftover marker to a test PR and confirm the CI gate fails; remove it and confirm the checks pass.
- Confirm unapproved, failing, stale and unresolved-review PRs cannot merge. Confirm a clean approved PR can merge through GitHub, not via direct push.
- Confirm no production deploy starts from a PR; verify staging and production jobs retain their existing successful-release behavior. Production workflow currently listens to main pushes and manual dispatch; changing the release trigger is outside this work.
- Record the ruleset URL, test PRs and CI run links in the handoff. Until the active ruleset and required check are verified, this work is not complete.

References: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository
