# Policy management

The Policies page is a central library for workspace leaders and administrators. Create and edit a name, optional description and individual required steps. Creating a policy never attaches it. New definitions always require check and sign; there is no verification or automatic-application toggle.

Attach existing policies from workspace settings (admin), project or goal pages. The searchable picker supports multiple selections; each attachment automatically applies to existing open and future tasks. Overlapping scopes are deduplicated. New direct reusable-policy selections on individual tasks are disabled; existing historical task snapshots and recurring legacy attachments are preserved. Task-specific ad hoc checks are unchanged. Policies do not introduce an extra mandatory independent task approval; the ordinary task approval workflow remains unchanged.

Editing applies to future policy applications. Detaching stops inheritance at that scope without erasing existing requirements. Retiring removes automatic attachments and prevents future applications; restoring makes a policy available for attachment again. Closed tasks and historical signatures remain unchanged.

## Deployment

Additive columns required on workflow_policies: description (default empty), signoff (default signed), retired_at (nullable). Back up and apply the staging schema before deployment using the runbook; production requires separate approval. Verify the PR against current staging and pass required review and quality checks.

## Acceptance checks

- Create a policy with numbered steps, verify no attachment exists and new definitions require signatures.
- Attach it from a project, goal or workspace and confirm inheritance into open and new tasks; overlapping scopes do not duplicate steps.
- Check and sign each step; verify completion is blocked until requirements are satisfied and generated children synchronize.
- Edit, detach, retire and restore; preserve prior snapshots and existing task approval and comment workflows.
- Verify workspace isolation, role permissions and responsive light/dark layouts.

The browser test requires a disposable local PostgreSQL database named policy_ci and a local seeded development server. Never run against staging or production.
