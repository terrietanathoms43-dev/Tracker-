# Comment-derived sub-tasks

Use **Create sub-task** on an open comment on an editable, live, open, top-level task. The dialog prefills the comment title and body, links to the exact comment, and defaults to mentioned users (or the current worker when no one is mentioned). The server derives the parent from the source comment; the new task shares the parent's project and goal. It retains the source-comment link and appears in the parent's Sub-tasks section.

Existing resolution behavior remains: the comment waits until all its linked live tasks are closed, including completed, rejected, cancelled or merged; reopening a child reopens the comment and, when necessary, the completed source task. Normal comments still support manual resolution. A comment-derived sub-task cannot be reparented away from or detached from its source. Legacy standalone linked tasks remain intact; no historical data migration or database schema change is required.

TrackWise allows only one level of sub-tasks; converting comments on an existing sub-task is blocked with an explanation rather than creating an unrelated task. Conversion also respects task edit permissions, edit locks and code-red restrictions. Independent recurrence is not offered in the conversion form.

## Validation

Run the standard quality checks and the Comment sub-task browser regression workflow. The browser test uses an isolated disposable local PostgreSQL database, creates a comment-derived task in the UI, verifies the database parent relationship, closes and reopens it, verifies the original comment state and confirms stakeholder permissions.
