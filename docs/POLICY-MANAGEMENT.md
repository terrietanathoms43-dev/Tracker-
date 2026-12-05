# Policy management

The Policies page is available to workspace leaders and administrators. Definitions can be created and attached at workspace (admin), project or goal level. Active reusable policies can be applied manually to tasks. Multiple overlapping attachments produce one snapshot per policy.

Verification is configured per policy: check only, check and sign, or sign by a different authorized teammate. The existing task approval workflow is unchanged. Old reusable snapshots without a verification setting still require signatures.

Editing a policy changes future applications only. Detaching stops inheritance at the selected scope; existing task snapshots and generated child tasks are retained. Retirement removes automatic attachments and excludes the definition from new applications, including recurring task copies; restoring makes it available manually and automatic scopes may be reattached. No historical checks or signatures are deleted.

## Deployment

Additive schema change to workflow_policies: description (default empty), signoff (default signed), retired_at (nullable). Follow the existing database backup and schema rollout process in RUNBOOK.md; use the approved staging database and review the drizzle schema push before applying it. Do not deploy application code against a database missing these columns. Production schema and application deployments require separate approval.

## Functional acceptance checks

1. Admin creates a workspace policy; leader creates project/goal policy. A member cannot access the management page.
2. Create a task in overlapping scopes and apply the same policy manually; only one set of generated steps appears.
3. Verify check-only, signed, and independently signed policy steps block completion until satisfied. A checker cannot independently sign their own check; an authorized teammate can.
4. Edit a policy; old tasks keep prior labels and signatures and new tasks receive the updated definition.
5. Detach one scope; other scopes still inherit. Existing tasks retain checks. Retire and restore; verify automatic reattachment is explicit.
6. Confirm retired policies do not appear in new-task selectors or break recurring task completion.
7. Confirm the existing task approval and comment workflows are unchanged.
8. Apply additional policies on an existing top-level task, and repeat tasks/goals to confirm fresh checks and active policy attachments are carried forward.

## Automated browser smoke test

The policy browser smoke test uses the existing test-login system, a local development server, and an explicitly disposable local PostgreSQL database named policy_ci. It refuses other databases. It exercises creation, manual application, generated-child synchronization, editing, retirement/restoration and workspace/role isolation. Run with POLICY_TEST_ISOLATED=1 after schema push, test seeding and starting the dev server. Never point this script at staging or production.
