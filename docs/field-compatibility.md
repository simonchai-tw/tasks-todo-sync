# Field compatibility

This is the canonical field-compatibility source for Tasks–To Do Sync. It records what the synchronizer projects between Google Tasks and Microsoft To Do, what is provider-specific or not yet verified, and what remains planned research. A field being visible in one provider's UI does not by itself establish an API projection; likewise, an unverified field is not a claim that an API cannot support it.

## Verified supported

These fields and operations are covered by the current implementation and automated validation. Real-account validation should still be run for a release or deployment claim.

| Field or operation | Projection | Boundary |
| --- | --- | --- |
| Title | Google ↔ Microsoft | Plain task title |
| Notes | Google ↔ Microsoft | Plain-text projection; simple Microsoft rich text is converted to text |
| Due date, times & reminders | Google ↔ Microsoft | Time Bridge: the canonical time record is `{ date, time }` state-side (wall clock only). Microsoft due/reminder ↔ Google Tasks notes marker `[TTS-TIME:HH:mm]` + optional dedicated Google Calendar projection. |
| Completion status | Google ↔ Microsoft | Incomplete ↔ complete, including reopen |
| Personal lists | Google ↔ Microsoft | Eligible paired lists; list names are projected |
| Create, edit, and delete | Google ↔ Microsoft | Deletion is guarded by confirmation and recovery records |
| Move between lists | Google ↔ Microsoft | Destination-first replacement; counterpart provider IDs can change |
| Subtasks / Checklists | Google ↔ Microsoft | Google subtasks ↔ Microsoft checklist items; 3-way merge, conflict isolation, empty-title guard (`'(Untitled)'`). Promoting a Microsoft checklist item to a top-level task (demote) is intentionally not implemented — see the guardrail note below. |
| Related resources & links | Microsoft / Google → Notes | Clean unversioned projection (`--- tasks-todo-sync ---`) with source tags (`[Gmail]`, `[Outlook]`, `[Google Docs]`); anti-ping-pong strip before compare |

## Provider-specific or unverified

The following may exist in a provider UI or payload but are not part of the verified cross-provider projection. They must not be treated as supported-field failures, and this list does not assert that either provider's API makes them impossible:

- recurrence (guarded by fail-closed contract gate `RECURRING_TASK_UNSUPPORTED` / `sendBothRecurrenceAlert_`). **One documented exception:** a cross-list move recreates the Microsoft task, so a recurring series collapses into a single task without its schedule. The move preview reports `recurrence` as metadata loss, and the operator receives an alert email when such a move completes. Set `SYNC_ALLOW_TASK_MOVES=false` to avoid it entirely;
- categories, color tags, and other Microsoft-only metadata;
- binary file attachments and raw attachment payloads;
- rich text styling and HTML formatting beyond plain text and managed resource blocks.

When these fields are encountered, the engine's preview and diagnostics may identify metadata loss or uninspected relationships. They are not silently promoted to a compatibility guarantee.

## Intentional guardrail: subtask demote is not implemented

Moving a Google subtask out of its parent (root → subtask demote, the reverse of
unnest) is **deliberately blocked at preflight**. The synchronizer implements no
demotion and never writes subtask metadata into a parent's notes.

This is a safety decision, not a missing feature. Microsoft checklist items
carry no notes or extended properties, so a demoted item has no artifact stamp
to prove which item an ambiguous resume created. Flattening a multi-child
parent into top-level tasks additionally has no proven zero-data-loss ordering
contract: a crash mid-flatten cannot distinguish an engine-created task from a
pre-existing user task. Rather than risk duplicate or lost tasks, the engine
refuses the operation.

The supported directions are unaffected: unnesting a Google child into a
Microsoft top-level task and re-parenting a Google child to a different parent
both remain implemented with crash-safe journals.

## Planned research

- Complete bidirectional real-account field matrix, including provider UI/API behavior and conversion rules.
- Rehearse reminders, recurrence, importance, categories, attachments, checklists, linked resources, and extension fields without treating UI presence as API proof.
- Validate concurrent edits and provider-specific formatting across supported account types.

## Supported environments

Initial installation and source updates require a Windows, macOS, or Linux desktop/laptop with Node.js 22+, a terminal, and a modern browser. Chromebook Linux is best effort. npm installation is not supported on phones; the Microsoft connection wizard remains mobile-responsive for reauthorization.
