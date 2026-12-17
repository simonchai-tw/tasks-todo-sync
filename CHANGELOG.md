# Changelog

All notable changes to this project are documented here.

Historical entries below describe each release at the time it shipped, including defaults that later changed. For current installation behavior, use the [README](README.md), [Quick start](docs/quick-start.md), [Deployment guide](docs/deployment.md), and [current audit](docs/audit.md). Subtask and checklist synchronization, Time Bridge (due time and reminder synchronization), and Google Calendar projection are on by default; the projection popup reminder and the notes time badge stay off unless you turn them on.

## 2.0.1 — 2026-12-17

Patch release of the 2.0 line focusing on web-app and OAuth hygiene, personal Gmail `"This app is blocked"` onboarding guidance, and desktop companion preference parity. No new OAuth scope and no re-authorization are required; every existing installation keeps its stored settings.

### Web app and authorization hardening

- **Strict JSON POST boundary**: `doPost` now requires an `application/json` content type and a string `action` inside a JSON object body, rejecting form or plain-text cross-site requests before dispatching actions.
- **No sensitive authorization or state dumps in execution logs**: `startAuthorization`, `startAdvancedAuthorization`, `exportSyncState`, and `exportRawSyncState` no longer print device codes, verification URLs, OAuth authorization URLs, or raw state JSON into Apps Script execution logs, while preserving their return values and sensitivity warnings.
- **Stale access token cleanup**: Failed or interrupted Personal Microsoft token refreshes and successful transitions to Advanced Entra authorization clear stale Personal access tokens immediately without discarding valid refresh tokens on transient errors.
- **Locked disconnect cleanup**: Clearing Personal Microsoft authorization now acquires `UserLock` and discards any pending device sign-in session or mode-switch approval together, preventing an in-flight poll from writing tokens back.

### Personal Gmail "This app is blocked" guidance

- **Five-step Standard GCP Project guide**: Added step-by-step instructions (External / **Testing** mode with your own Gmail added under **Test users**, free with no billing or credit card required) to the README, Setup wizard, website, and deployment guide.
- **Updated public roadmap**: Replaced the retired Google Drive cold-storage and attachment-vault notes with the open-standard CalDAV (`VTODO`) direction and zero Google Drive OAuth permissions.

### Desktop companion preference parity

- **All six setup wizard controls in Settings and CLI**: Aligned the Windows companion Settings view and the CLI `preferences` command (`--calendar-intake`, `--time-badge`, `--completed-retention-mode`, `--completed-retention-days`) with calendar projection, calendar reminders, calendar intake, notes time badge, completed-task retention mode, and retention window in days.

### Verification

- `npm test`: 808/808 passing.
- `npm run check` (static validation + 35-file package dry-run), `npm run docs:check` (808/808, v2.0.1), and `git diff --check`: clean.
- Windows companion `dotnet test`: 101/101 passing.
- Version `2.0.1` is consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge, this changelog, and the companion project (`Version`, `FileVersion`, `AssemblyVersion`).
- Runtime: 24 canonical Apps Script source files.

## 2.0.0 — 2026-12-08

The first stable release of the 2.0 line. It changes how a round reads the two providers, adds bounded completed-task retention, and fixes a deletion path that could remove a Microsoft task while deletion was switched off. No new OAuth scope and no re-authorization are required; every existing installation keeps its stored settings.

### Faster rounds with a full reconciliation safety net

A sync round now reads only what changed since the previous round — Google Tasks by its update watermark, Microsoft To Do by its delta feed — instead of re-reading both complete task inventories. Every sixth round still performs the full reconciliation, because a hard deletion is something no change feed can prove. A round that has lost its change-feed token falls back to a full read and re-seeds the token instead of failing. On the verification account a fast round took 6.0–9.2 s against 13.0–21.1 s for a full round.

### Completed-task retention

Mapping records for pairs that both providers report completed are now evicted once the later of the two completion timestamps is older than the retention window (90 days by default, 14-day floor). Evicted pairs are remembered by id and fingerprint so they are not recreated as duplicates, and a genuinely reopened task still synchronizes. Set `SYNC_COMPLETED_RETENTION_MODE=OFF` to keep completed history, or change the window with `SYNC_COMPLETED_RETENTION_DAYS` (14–3650).

### Bounded deletions per round

A round now deletes at most 15 remote tasks. A larger backlog keeps its confirmation state and converges over the following rounds instead of spending one round on a long delete sequence, which keeps a round inside the Apps Script execution limit on large accounts.

### Deletion safety fix

With deletion switched off, a pair whose Google side was deleted in the Google Tasks UI used to have its Microsoft counterpart deleted by the engine anyway, because a provider-proven absence bypassed the deletion switch. A live measurement recorded a Google-originated recurring task clearing its Microsoft counterpart daily. The engine now retires the mapping and leaves the counterpart alone, so each side lives its own life exactly as the deletion switch promises. A pair missing on both sides is probed on both sides before anything is retired.

### Category and importance mapping requires confirmation

Writing Microsoft importance and categories from Google Tasks is no longer controlled by a property switch. It now requires an explicit confirmation: a preview that returns only opaque ids and counts, the preview token, and an acknowledgement string. Without a durable confirmation record the engine performs zero Microsoft metadata writes. The preview reports whether writes are confirmed, not whether a switch is set.

### Simplified defaults

Time Bridge, subtask and checklist synchronization, recurrence advancement, notes three-way merge and the provider change feeds are core capabilities and are always on. Seven developmental switches are no longer read; stale properties are ignored. Microsoft linked resources are projected read-only into the managed body block, and the engine never creates native Microsoft linked resources.

### Setup wizard

The wizard now exposes six controls instead of two: calendar projection, calendar projection reminder, calendar-backed due intake, the notes time badge, the completed-task retention window and the completed-task retention mode. Every control reuses the existing fail-closed validation, and the wizard reports the clamped effective retention window so the UI never shows a number the engine would not honour. A blank retention field leaves the stored value alone.

### Verification

- `npm test`: 802/802 passing.
- `npm run check` (static validation + 35-file package dry-run), `npm run docs:check` (802/802, v2.0.0) and `git diff --check`: clean.
- Version `2.0.0` is consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge, this changelog and the companion project (`Version`, `FileVersion`, `AssemblyVersion`).
- Runtime: 24 canonical Apps Script source files.

## 1.5.0 — 2026-12-01

The first stable release of the 1.5 line. Synchronization behavior is identical to 1.5.0-rc.2, which is carried forward unchanged: calendar-backed due intake, crash-safe subtask moves, recurring-task advancement, notes three-way merge, and due-date fingerprint alignment are core behavior. This release removes engine code that no longer had a caller and corrects one documentation statement. No new OAuth scope and no re-authorization are required.

### Engine cleanup

Fourteen private helpers and three unused constants with no remaining reference anywhere in the engine, the test suite, the packaging scripts or the desktop companion were removed (about 135 lines net), together with a no-op error wrapper in the task create path, an unreachable statement in the state validator and three unused local variables. Each symbol was confirmed to have no caller before removal, and a new guard test fails if a retired name is reintroduced into the engine sources.

### Documentation correction

The "current behavior" note at the top of this changelog still described subtask synchronization and Google Calendar projection as opt-in. Both are on by default, and the note now matches the README.

### Verification

- `npm test`: 733/733 passing (732 existing tests plus the new retired-symbol guard).
- `npm run check` (static validation + package dry-run), `npm run docs:check` (733/733, v1.5.0) and `git diff --check`: clean.
- Version `1.5.0` is consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge, this changelog and the companion project (`Version`, `FileVersion`, `AssemblyVersion`).

## 1.5.0-rc.2 — 2026-11-19

The second release candidate for 1.5.0. It fixes a false "incomplete clasp credentials" warning shown by the desktop Dashboard on machines where the sync engine is already correctly authenticated, and refreshes two server dependencies. No new OAuth scope and no re-authorization are required.

### Dashboard credential detection fix

The Dashboard's `status` view could report "The clasp credentials are incomplete" even when `clasp login` had succeeded. The credential reader now accepts all current clasp credential layouts — the modern multi-account store, the legacy per-project fields, and the legacy global token — and still fails closed without any network access when a store is genuinely incomplete. Genuinely incomplete setups continue to show setup guidance instead of a silent failure.

### Dependency refresh

Two local-server dependencies were refreshed: `hono` to 4.13.18 and `@hono/node-server` to 2.1.8. No behavior change is expected; the full test suite passes unchanged.

### Verification

- `npm test`: 732/732 passing (the Dashboard credential reader adds 5 tests: modern store, legacy local, legacy global, precedence, and fail-closed behavior).
- `npm run check` (static validation + package dry-run), `npm run docs:check` (732/732, v1.5.0-rc.2) and `git diff --check`: clean.
- Version `1.5.0-rc.2` is consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge, this changelog and the companion project (`Version`, `FileVersion`, `AssemblyVersion`).
- Windows installer: `Tasks-ToDo-Sync-Setup.exe` (58.4 MB, `ProductVersion 1.5.0-rc.2`, SHA-256 `2bb02836bef295335af915d48a4a0a4717be1fa66edf83e485396f977ae5763c`). The `v1.5.0-rc.2` release carries exactly four assets — the installer, `RELEASES-win-x64`, `releases.win-x64.json` and `TasksToDoSync-1.5.0-rc.2-win-x64-full.nupkg` — and both indexes reference only that full package.

## 1.5.0-rc.1 — 2026-11-18

The first release candidate for 1.5.0. It promotes verified scheduling and collaboration features to core engine behavior, fixes due-date fingerprinting for tasks that start without a due date, and removes four developmental feature switches. No new OAuth scope and no re-authorization are required.

### Calendar-backed due intake

When a timed task is projected to the dedicated Google Calendar, a time edit made on the engine-owned calendar event is now read back into the paired task and synchronized to Microsoft To Do. Intake is read-only against Calendar events, uses a synchronization watermark, and fails closed for all-day or foreign-event collisions. It is **on by default**; set `SYNC_CALENDAR_INTAKE=false` to keep Calendar projection one-way.

### Crash-safe subtask moves

Moving a Google child task to another parent, or back to the top level, now resumes safely after an interrupted round. The move journal performs the new-side create, rebind, and old-side delete in a bounded order; ambiguous outcomes park without remote writes, and metadata-bearing children are held rather than silently losing notes or due dates. Demoting a parent remains preflight-blocked.

### Recurring-task advancement

Completing a Microsoft recurring task advances the paired Google due date and holds completed history instances out of the create path. A bounded recurrence-grid check and non-completed echo hold prevent duplicate instance creation across provider timing differences.

### Notes three-way merge

Concurrent notes edits that touch different lines merge on both sides. Concurrent insertions at the exact same line anchor remain a deliberate conflict and freeze safely instead of guessing an order. The merge preserves recurrence markers and engine-managed resource blocks.

### Due-date fingerprint alignment

Tasks created without a due date now seed the same due fingerprint on both providers. Previously, adding a due date later could be treated as a permanent conflict and silently fail to sync in either direction.

### Simplified defaults

Time Bridge, subtask and checklist synchronization, recurrence advancement, and notes three-way merge are core capabilities and are always on. The former `SYNC_TIME_BRIDGE` and `SYNC_ENABLE_SUBTASKS` switches are no longer read; stale properties are ignored. Calendar-backed due intake defaults to `true` and remains a user choice. Calendar projection, projection reminders, the notes time badge, category/importance mapping, and deletion/move authorization remain user-facing controls.

### Packaging

The npm package now carries all 21 canonical Apps Script source files, including the Calendar intake and subtask move modules. The deployment validator rejects a package that omits any canonical runtime file.

### Verification

- `npm test`: 727/727 passing.
- `npm run check` (static validation + package dry-run), `npm run docs:check` (727/727, v1.5.0-rc.1) and `git diff --check`: clean.
- Version `1.5.0-rc.1` is consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge, this changelog and the companion project (`Version`, `FileVersion`, `AssemblyVersion`).
- Live verification was performed on a disposable test Apps Script account with no manual overrides for the newly promoted core features: two complete sync rounds were green, state was not corrupt, and deleted test pairs converged to zero mappings.
- Windows installer: `Tasks-ToDo-Sync-Setup.exe` (58.4 MB, `ProductVersion 1.5.0-rc.1`, SHA-256 `3282ac1325a11cf6df49b295a0b27b41127a628810bd2aabbbed7fc7342dfa853`). The `v1.5.0-rc.1` release carries exactly four assets — the installer, `RELEASES-win-x64`, `releases.win-x64.json` and `TasksToDoSync-1.5.0-rc.1-win-x64-full.nupkg` — and both indexes reference only that full package.

## 1.2.0 — 2026-11-08

A feature release landing four sync-engine improvements. The two capabilities that rewrite existing user data — the notes-tail time badge and category/importance mapping — ship **opt-in and OFF by default**; upgrading changes no existing notes, importance or categories. No new OAuth scope and no re-authorization are required.

### Resource journal convergence pruning

`rec.res.journal` is compacted to its last entry after two consecutive converged rounds. A persisted top-level counter (`resourceJournalConvergedRounds`) survives restarts, and the guard refuses to prune while any of six pending tables (`pendingTaskDeletions`, `deletionJournal`, `taskMoveJournal`, `absenceHolds`, `mutationJournal`, `subtasks.conflicts`) is non-empty. A journal whose last entry is still `WRITTEN` keeps its full history so crash-adoption evidence is never lost. Only the `journal` key changes; all four fingerprint fields are untouched.

### Expanded checklist-item reads with a bounded fallback

Subtask discovery reads checklist items through a dedicated `$expand=checklistItems` task GET. Measured against the per-task read at 0, 10, 35 and 60 items, both paths returned identical item sets with no follow-up page. Parents covered by the expanded read skip the per-parent GET; a missing task, a non-array payload, a `checklistItems@odata.nextLink`, or any expanded-read failure falls back to the original bounded per-parent path. `SUBTASK_DISCOVERY_MAX_PARENTS_` stays at 10, `budgetStatus` stays `STATIC_CONSERVATIVE`, and the existing inventory URL is unchanged.

### Notes-tail time micro-badge (opt-in)

`SYNC_TIME_BADGE` (default `false`) renders an exact clock badge at the end of the user's notes, before the `--- tasks-todo-sync ---` managed block. Stripping runs inside the fingerprint projection chain and removes **only** a string byte-identical to `rec.rem.lastRenderedBadge`, so the badge cannot drift `rec.fp.notes` into a phantom field conflict. User-written clock text, VS16 variants and the full clock-symbol range are preserved; MALFORMED/AMBIGUOUS managed blocks skip the field entirely instead of falling back to raw notes. Turning the knob off freezes existing badges rather than batch-deleting them.

### Category and importance mapping (opt-in)

`SYNC_ENABLE_CATEGORY_IMPORTANCE` (default `false`) maps a leading `[!] ` or a star-then-space prefix in a Google title to Microsoft `importance: high`, and a `#tag` line placed last, before the managed block, to Microsoft `categories`. Two independent fingerprints (`importanceFp`, `categoriesFp`) run separate three-way comparisons. **"No marker" means Leave Alone, never `normal` or `[]`**, so existing Microsoft importance and categories survive the first enabled round; Microsoft `low` is never mapped or overwritten. Enabling requires a two-stage, read-only preview plus explicit confirmation before any Microsoft write. Categories use the account's built-in `masterCategories` display names — no `MailboxSettings.ReadWrite`, no re-authorization and no lookup table.

### Validation and a repeatable integration check

A repeatable integration check pins a disposable Google/Microsoft list pair so the engine cannot auto-create a list, runs one complete `syncAll()` round, then restores all stored settings and both cloud inventories. The measured round completed in 4.5 s, advanced the convergence gate from 0 to 1, cleared the consecutive-failure counter from 1 to 0, left both inventory ID sets unchanged and left no test residue. A corrected comment in `providers.gs` reflects the measured read path.

### Release scope and known limitations

- This is an **engine release shipped together with a rebuilt Windows installer**. The desktop companion and the installer assets are rebuilt at 1.2.0 and attached to the `v1.2.0` GitHub Release, which is the Latest Release; `/releases/latest/download/` therefore keeps serving a complete asset set. Creating a new Latest Release without installer assets is what broke 1.0.1 and forced 1.0.2.
- Deploying the engine to a personal Apps Script project is a separate step and does not change this tag.
- The micro-badge has no atomic compensation if one side's write succeeds and the other fails; a one-off stale badge is possible, but no data is deleted.
- Category names are persisted as a fingerprint rather than plaintext; a category renamed in Microsoft cannot be detected through the Tasks API.

### Verification

- `npm test`: 604/604 passing.
- `npm run check` (static validation + package dry-run), `npm run docs:check` (604/604, v1.2.0) and `git diff --check`: clean.
- Version 1.2.0 consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge, this CHANGELOG and the companion project (`Version`, `FileVersion`, `AssemblyVersion`).
- Live verification was performed in a dedicated test environment, including one complete sync round; personal credentials, production Apps Script and live task data were not touched.
- Windows installer: `Tasks-ToDo-Sync-Setup.exe` (58.3 MB, `ProductVersion 1.2.0`, SHA-256 `024b75db6be167c805561e0298580ddc3d54f18cbfa527e803022c47d7724de9`) rebuilt from the 1.2.0 publish output. The `v1.2.0` release carries exactly four assets — the installer, `RELEASES-win-x64`, `releases.win-x64.json` and `TasksToDoSync-1.2.0-win-x64-full.nupkg` — and both indexes reference only that full package, so older installations upgrade through the full package without a missing delta baseline.
- Dependency security: `npm audit` reports 0 vulnerabilities after root `overrides` pin `zod 4.6.7`, `gaxios 8.3.2`, `googleapis-common 9.3.1` and `gcp-metadata 9.2.3`. The vulnerable `rimraf` / `glob` / `minimatch` chain is removed from the tree entirely; the clasp CLI smoke check still reports 3.4.0 and all 604 tests pass.

## 1.0.2 — 2026-11-07

A desktop repack release. The engine code is unchanged from 1.0.1; no new features, no default changes, and no application source changes. This version exists so the corrected engine actually reaches installed Windows companions.

### The installer is shipped again

1.0.1 was published as the latest GitHub Release without any Windows installer assets. Because `/releases/latest/download/` resolves only against the newest release, both update indexes and the setup file returned 404: the website download button was broken and installed clients could not discover an update. A new version is required for every new setup file, otherwise the updater offers repair or uninstall instead of an upgrade. Hence 1.0.2.

- The bundled engine is now the 1.0.2 package produced from this release tree, and the build fails closed unless the bundled engine version matches the companion version.
- Product, file and assembly versions in the companion project are aligned to 1.0.2.
- The release carries both update indexes, the full and delta packages, and the wizard `Tasks-ToDo-Sync-Setup.exe`, restoring the download button and the automatic update feed.

### Existing installations keep their settings

Configuration, engine files, runtime, backups and the Apps Script binding live outside the folder an update replaces. Updating from 1.0.0 in place does not clear settings, does not require re-authorization, and does not replay the setup wizard.

### Verification

- `npm test`: 563/563 passing.
- `npm run check` (static validation + package dry-run), `npm run docs:check` and `git diff --check`: clean.
- Version 1.0.2 consistent across `package.json`, `package-lock.json`, `docs/reliability.json`, the website badge and the companion project.

## 1.0.1 — 2026-11-07

A patch release that repairs five regressions found in 1.0.0 during a verification review. No new features, no default changes, and no setup or deployment flow changes. The full suite now stands at 563 tests.

### The state validator no longer rejects its own resource journal

`rec.res.journal` is written by the managed-resource block merge path, but the strict state validator did not list it as an allowed key. Any round that recorded a projection intent therefore failed the next save/load cycle with `STATE_MALFORMED`. The journal stays where the writer puts it, gains an allowlist entry and `assertResourceJournalEntries_`, which validates sides (`google` / `microsoft`), 32-hex block fingerprints, timestamps, results and a bounded length. Malformed entries still fail closed. Relocating the journal to a top-level table was rejected: it also changes mapping deletion and deletion-rollback snapshot/restore semantics, which is outside a patch release.

### A Microsoft reminder echo is no longer adopted as a user edit

Time Bridge previously compared the remote reminder against `rec.rem.ms`, a legacy boolean ownership flag that migration removes. Across a time-zone or DST change the wall-clock contract could look like a user edit and be adopted. The guard now uses the existing `rec.rem.msAt` UTC instant echo, migration preserves `msAt`, the Microsoft renderer refreshes or clears the echo, and Calendar projection freezes for recurrence-guarded tasks so the two surfaces cannot diverge. `rec.td` is documented as invariant wall-clock time under the current effective sync time zone.

### Two leading Google notes headers are now parsed together

A `[TTS-TIME]` ticket could push the `[TTS-REC]` marker off the first line, where the single-header parser no longer recognised it. `parseLeadingTtsHeadersUnified_` now parses the first two lines in either order, keeps the existing lenient formats (fullwidth brackets and colons, surrounding whitespace, `NONE`), and still fails closed when a TIME ticket appears below line two. After the splice consumes a ticket, the same-round snapshot is refreshed (`gTask.notes = finalNotes`) so the merge does not write the consumed ticket back.

### The post-splice fingerprint uses the merge baseline

After splice, `rec.fp.notes` was computed from a raw projection while merge compares `ordinaryFieldFp_`. The asymmetry could make a consumed TIME ticket look like a fresh user edit on the next round. Both now use `ordinaryProjectGoogle_` + `ordinaryFieldFp_`, and an unmergeable projection (for example a malformed managed block) keeps the old baseline rather than writing a false one.

### Calendar quota is charged only for real API attempts

`opsCount` was incremented on every renderer pass, including fingerprint hits that issued no network call, starving later tasks in the same round. Counting now happens after a fingerprint miss and immediately before the first real `Calendar.Events` call, via an optional `consumeOp` callback. Failed API attempts are charged too, so a failing endpoint cannot be retried without bound inside one round.

### Verification and dependency maintenance

- Time-zone behaviour, notes round-trips and state persistence were verified in a dedicated test environment, including real `Utilities.formatDate` across Taipei / Tokyo / New York in winter and summer, Google Tasks notes with newlines and fullwidth characters re-read after an update, and three real state persistence rounds carrying a journal entry.
- Applies `fast-uri` 3.1.9, `body-parser` 2.4.0 and the transitive `qs` 6.17.1 lockfile bumps manually, without squashing bot-generated changes.

## 1.0.0 — 2026-10-14

First stable release. The engine fixes below came out of a five-axis adversarial review of 0.9.9 (state machines, fuzzing, concurrency, mutation testing, static consistency); each one ships with a regression test, and the full suite stands at 549 tests.

### A timed due date edited on Google now reaches Microsoft

Under Time Bridge, changing only the DATE of a due that carries a reminder on Google never landed on Microsoft: the merge deliberately leaves the due write to the Microsoft renderer (which owns due + reminder as one payload), but the renderer compared its target against Microsoft's unchanged current value and concluded there was nothing to do — a deadlock where the edit silently never arrived, on every round, forever. The merge now treats its own planned outcome as authoritative, and clearing the date also clears Microsoft's due in the same round while parking the leftover reminder for one cleanup pass.

### A locked-out dry-run can no longer schedule a deployment

0.9.9 claimed the setup wizard stops before scheduling when the read-only preview fails; the fix was incomplete. When another sync round holds the script lock, `dryRunReport()` returns null, the check dereferenced that null into the error path — but only after the "preview passed" flag was already set, so the trigger was created anyway on top of a preview that never ran. The flag is now set only after every value the check depends on has been read, and a null preview genuinely schedules nothing.

### An invalid auth mode no longer wedges the next poll

`pollPersonalMicrosoftAuth_()` resolved the auth mode before entering its try block, so an invalid `MS_AUTH_MODE` threw while still holding the user lock — every later poll then deadlocked on the orphaned lock until the execution timed out. The resolution now happens inside the try, and the existing finally releases the lock on every exit path.

### Managed-block display names no longer corrupt emoji

Resource display names are truncated at 200 code units; a name ending near the limit could split a surrogate pair in half, writing a lone surrogate into the managed block in Microsoft notes, where it fails to round-trip through JSON and Graph. Truncation now counts code points, so an emoji at the boundary survives whole.

## 0.9.9 — 2026-10-13

### Subtask deletions obey the master delete switch

Turning off `SYNC_ALLOW_DELETIONS` now really means nothing gets deleted. Previously the switch governed tasks and lists but not subtasks: with subtask sync enabled (the default for fresh installs), Google subtasks and Microsoft checklist items could still be deleted while the operator believed deletion was off. Deletion evidence is still collected while the switch is off, mappings are kept, and everything resumes the moment you turn it back on.

### Cross-list moves that lose a repeat rule now tell you

Moving a task between lists recreates it on the Microsoft side with only title, notes, due date, and status. When the original was a Microsoft-native repeating task, the repeat rule cannot come along — the whole series becomes a single task. The move still proceeds (that is the documented behavior), but you now receive a de-identified alert email naming exactly what could not be carried over, so a vanished series is never a surprise.

### Sync that runs out of time budget is no longer silent

A round that hit the Apps Script execution limit used to return a partial result and update nothing: no failure counter, no alert, and no health signal — a permanently stalled sync looked healthy. `healthCheck()` now reports how long it has been since the last successful sync, and repeated exhaustion triggers a rate-limited alert email.

### Setup, client, and wizard hardening

- **Side-effect actions are POST-only.** The web app's `doGet` used to accept any whitelisted action, including `syncAll`, via URL parameters — a browser request carrying your login cookie could trigger them. Read-only actions stay on GET; anything that writes now requires POST. The desktop companion was already POST-only and is unaffected.
- **A failed dry-run no longer schedules a broken deployment.** `setupWizardFinalize()` recorded a failed preview and created the trigger anyway, so the first round started from a known-bad state. It now stops before scheduling and tells you to fix the failure first.
- **The client timeout covers the full server budget** (180s → 330s): first-round builds on large accounts used to time out client-side while the server kept syncing, and the retry then hit the global lock.
- **The wizard's list confirmation shows real names.** `listGoogleTaskLists()` logged its result without returning it, so confirmation cards silently degraded to raw provider IDs.
- **Time Bridge legacy migration no longer runs when the bridge is off.** It used to rewrite notes on every round regardless of the switch.
- **Removing every Google link clears the managed block** in Microsoft notes instead of leaving a stale block behind.
- **Abandoned checklist-item create records get tombstones**, so a Microsoft item abandoned mid-create is not re-posted to Google as a duplicate.

### Documentation and website honesty pass

- **Calendar defaults were documented backwards.** Projection is ON by default and the popup reminder is OFF; the guides claimed the reverse, and the iPhone double-ring advice was written against the wrong default.
- **The recurring-task disclosure now matches the move path.** The compatibility guide claimed repeating tasks are always refused, while the cross-list move path discloses the loss and proceeds.
- **The audit's file count is labeled as a point-in-time fact** (19 canonical files as of this release) instead of contradicting itself.
- **The raw-state export warning matches what it exports.**
- **The website states its boundaries before you connect**: personal Microsoft accounts only, the exact OAuth scopes, the ~300-pair operating envelope, calendar projection being on by default, and the `[TTS-TIME:15:30]` note marker.
- **The Mac/Linux bootstrap references `@latest`** instead of a pinned version, and the website's terminal demo no longer overflows on small phones.

## 0.9.8 — 2026-10-13

### Operator release exit for wedged task-create batches

A `microsoft_to_google` batch that reached CLEANUP_PENDING with every entry ACKED — and then lost its Microsoft sources mid-flight — had no exit: the finalize guard correctly refused to commit a mapping whose source vanished, but the batch stayed active, ordinary sync stayed fenced, and every trigger round re-threw the same fatal error forever (`TASK_CREATE_FINALIZE_MISSING`). Two new operator actions close that hole, gated on live evidence:

- **`previewTaskCreateBatchRelease()`** re-reads both sides of every item under the global lock and classifies it. Release is allowed only when every item is `SOURCE_LOST_DEST_ALIVE`, `DEST_LOST_SOURCE_ALIVE`, or `BOTH_LOST`; ALIVE+ALIVE (the batch should finalize normally), non-ACKED entries (owned by the existing HELD_* flows), and any failed read are NOT_SAFE.
- **`applyTaskCreateBatchRelease(params)`** clears the batch only after re-verifying the same evidence live, strips create sentinels from surviving Google twins, and hands every survivor back to the ordinary unmapped-create flow, which reposts it with fresh dedup machinery. Nothing is deleted by this action; it requires the same duplicate-risk confirmation as `RELEASE_FOR_REPOST`.

### Installer size and download stability

- **The Windows installer is 31% smaller** (84.5 MB → 58.2 MB): TypeScript declaration files (`*.d.ts` — 168 MiB unpacked, 71% of the bundled engine, pulled in transitively by `@google/clasp` and never loaded by Node at runtime) and .NET debugger/designer assemblies are excluded from the package. Runtime behavior is unchanged.
- **The installer filename is fixed** (`Tasks-ToDo-Sync-Setup.exe`), so the website and docs can bind one permanent download URL that always resolves to the newest release.
- **Update-check failures read as plain language** instead of raw HTTP errors such as "403 (rate limit exceeded)".

## 0.9.7 — 2026-10-11

### Recurrence storm fixes (2026-10-11 incident)

Microsoft-native recurring tasks (recurrence set on the Microsoft side) are now owned entirely by Microsoft's recurrence engine; the sync engine never writes to them. The 2026-10-11 incident produced 12 duplicate Google copies in 40 minutes: the engine touched native recurring tasks (complete/delete/due write), Microsoft spawned the next occurrence, and the engine copied each spawn to Google as a "new" task while its own notes merge kept erasing the safety marker.

- **The `[TTS-REC]` marker can no longer be erased**: the marker line that the Microsoft→Google create path stamps on top of the Google notes was treated as user content by the ordinary notes merge, so an empty Microsoft body overwrote the Google notes and disarmed the both-recurrence guard. The merge now strips the marker before comparing and re-attaches it when composing the Google payload.
- **Completed and due writes are dropped for native recurring tasks**: writing completed or due into a Microsoft recurring task re-anchors the series and makes Microsoft spawn the next occurrence. The merge drops these two writes (`MS_RECURRENCE_IMMUTABLE` in the execution log) while title and notes stay writable.
- **The Time Bridge renderer never writes due or reminder into a native recurring task**: the same re-anchoring hazard through the reminder/due render path.
- **A Google-side delete of a native recurring task is held** (`MS_NATIVE_RECURRENCE`): deleting the recurring task on the Microsoft side — which ends the series properly — is the supported way to remove it.

## 0.9.5-alpha — Shipped in the v0.9.x line (no standalone tag or release)

### Defaults

- Calendar projection (`SYNC_CALENDAR_PROJECTION`) now defaults to **on**; calendar reminders (`SYNC_CALENDAR_PROJECTION_REMINDER`) now default to **off**. Previously projection was opt-in and reminders were on. Existing projects with these properties already set are unaffected.

### Windows companion fixes

- **Detect works again**: the companion-protocol `detect` command referenced `randomUUID()` without importing it from `node:crypto`, so every detect run crashed before producing output. Fresh installs are unaffected; the import is now explicit.
- **Install creates its own deployment**: a fresh project no longer redeploys the Google-managed initial HEAD deployment (which clasp reports as succeeding without returning JSON). `install` always creates a new deployment; `update` redeploys only the deployment recorded in the companion marker, preserving the web-app URL.
- **Engine CLI failures now include clasp output**: the "did not return JSON" error message now quotes the first 400 characters of clasp stdout and stderr instead of reporting nothing.
- **GAS project title aligned to `Tasks-ToDo-Sync`** (hyphenated) so the companion's exact-title detect matches projects created by earlier release lines.

### Windows companion protocol

- Adds JSON-only local CLI commands for the Windows companion to check the environment, detect existing Apps Script installations, install a new project and immutable web-app deployment, update the same project/deployment in place, read bounded cloud status, trigger `syncAll`, and save fixed companion preferences.
- Adds bounded setup preferences for the dedicated `Tasks-ToDo-Sync` calendar projection, calendar reminders, and an optional alert email override. Preferences use strict boolean validation and a conservative email allowlist; arbitrary Script Properties cannot be written through this endpoint.
- Updates never delete and recreate an Apps Script project. The safe update path preserves `scriptId`, pulls a timestamped backup, refuses unmanaged files, pushes the canonical file set, creates a new version, and updates the existing deployment.

## 0.8.4 — 2026-10-02

### Connection-layer UrlFetch failures are retried in every language

- **What happened**: a single sync round failed with Google's localized "cannot open URL" error for the Microsoft Graph endpoint — 29 rounds succeeded around it, so this was a one-off network blip between the Apps Script and Microsoft data centers, not a code defect. A read-only probe pushed into the live project confirmed the Graph endpoint was healthy from the Apps Script environment (200/401/204 across three targets).
- **Root cause of the harsh reaction**: `isUrlFetchTransientError_` matched a hardcoded allowlist of English message fragments, so a connection-layer failure reported in any other language (or any new phrasing) skipped the in-round retry entirely.
- **Fix (semantic inversion)**: a UrlFetchApp exception means the request never produced an HTTP response — DNS, reset, timeout, quota, or a localized cannot-open-URL — and is **transient by default**, retried with the existing exponential backoff. Only argument-level mistakes (invalid argument/value/URL) are excluded as permanent. Language-independent, immune to Google rewording.
- **Alert behaviour unchanged**: the fatal-error email still fires only after all in-round retries are exhausted, and its 24-hour cooldown still caps it at one per day.
- **Test guard in action**: the v0.8.3 date-bomb scan caught two more calendar-literal fixtures the very next day (pinned "tomorrow" drifted into the danger window) — marked "FIXED-DATE-OK" as static nowMs-injected fixtures.

## 0.8.3 — 2026-10-01

### Three boundary bugs from the external advisory review fixed

- **Advisory A — parent-loss evidence is now actually produced**: `discoverRelationshipsReadOnly_` classified Microsoft parents as `PARENT_NOT_FOUND` but never collected their ids, so the subtask-specific Microsoft parent-loss branch in `subtaskObserveDeletionEvidence_` could never fire. The discovery result now carries `notFoundParentIds` and the observation bridge feeds it through.
- **Advisory B (P0) — deletion journal recovery no longer deletes with the wrong list id**: journal rows intentionally excluded `gListId` from persistence, so a recovery round fell back to `row.parentMsListId` — a Microsoft list id — against the Google API. The guaranteed 404 was misread as not-found and finalized, orphaning the Google checklist child. `gListId` is now persisted (state schema allowlist extended) and a row without it parks in UNCERTAIN instead of faking a not-found finalize.
- **Advisory C — cross-list moves keep the canonical time record**: `putMapping_` rebuilt mapping rows without `td`, discarding `td.retry` and `td.quarantine` on a cross-list move and reviving quarantined pairs. The time record now survives mapping rebuilds.
- **Test infrastructure: date-bomb fixtures defused and guarded**: the `timeBridgeRun_` integration fixture mixed a pinned calendar date with the real clock and broke the moment the calendar advanced (the same class of failure WO-2 fixed in v0.7.x). The fixture is now anchored on the real clock with a marker 25 hours ahead, and `validate.mjs` gained a static scan that fails any test date literal within ±1 day of today unless explicitly marked `FIXED-DATE-OK`.

## 0.8.2 — 2026-10-01

### Microsoft reminder alarms no longer drift forward 20 minutes per round

- **Root cause fixed**: the R-1 guard `max(due instant, now + 20 minutes)` re-applied on every sync round made the renderer's own write drift forward — each round the reminder moved to `now+20`, the next round read that drift back as a hand-set Microsoft time, and re-lifted it again. Recurring tasks (which re-arm their alarm daily) replayed the loop every day: after the trigger time passed, the reminder kept sliding 20 minutes at a time.
- **The +20 guard is now a one-shot at record creation** (`timeBridgeApplyExpiryLift_`): a `[TTS-TIME:HH:mm]` marker whose moment already passed lifts the alarm to now+20 minutes once (now+5 when +20 crosses midnight, now at the 23:59 edge) and from then on the renderer writes exactly the authored time. Hand-set Microsoft times, recurring engines, and future alarms keep their former behavior; a past alarm is left exactly as Microsoft holds it instead of being repainted.
- **Adoption contract restored**: because renderer writes now converge on a stable instant, the "a difference means the user edited it" assumption in `timeBridgeMsAdoptObservation_` holds again — no adoption change needed, the feedback loop is structurally gone.
- **Tests**: R-1 boundary tests rewritten for the authored-instant semantics; new regressions cover the one-shot lift (+20/+5/now ladder), the no-repaint rule for past alarms, and the convergence of a second renderer pass.

## 0.8.1 — 2026-09-27

### Fresh wizard installs enable subtask synchronization by default

- **`SYNC_ENABLE_SUBTASKS=true` joins the setup defaults** (`PUBLIC_SETUP_DEFAULTS`, pinned by the static validator): new installs through the 3-step wizard now synchronize subtasks and checklists without an extra property. The runtime fallback when the property is absent remains off, existing explicit Script Properties are preserved, and Google Calendar projection stays opt-in via `SYNC_CALENDAR_PROJECTION=true`.
- **Rationale**: the subtask engine carries 41 dedicated unit tests, live real-account verification with a clean 0-task-residue reset, and three released versions of field exposure (v0.6.0 → v0.8.0) — the "ship it dark because it is new" rationale no longer holds.
- **Docs**: README feature table, quick-start, the deployment defaults table, and the engineering audit header now reflect v0.8.1.

## 0.8.0 — 2026-09-23

### Time Bridge v3.0 — canonical time record and idempotent renderers

- **Time becomes a first-class citizen of sync state**: each mapped pair carries `rec.td = { date, time|null }` — wall clock only, never an instant and never a time zone, so the cross-time-zone class of defects has no structural cause. The `[TTS-TIME:HH:mm]` marker is now an *intake ticket*: it is parsed into the record, and then spliced out; after that, state is the truth. The marker grammar and the Gemini/voice capture flow are unchanged.
- **Marker parsing, Microsoft writes, and calendar projection are independent, idempotent renderers** that converge on the record through fingerprints. The five-stage Time Bridge journal, its dead-letter table, the `rec.rem.ms` / `msAt` ownership tri-state, the surrender triggers, and the trigger2/trigger3/trigger4 event detectors are **deleted**; their semantics are covered by fingerprint comparison in the ordinary merge, by the Microsoft renderer adopting a hand-set Microsoft time, and by recomputing `fp.notes` from the final spliced string.
- **`due` has a single owner again**: the ordinary three-way merge owns the due date and the whole `{date, time}` unit; the Microsoft renderer owns the time and the reminder. The former Time Bridge ownership carve-out is gone, which structurally removes the WO-7 class of bug (a `due` frozen out of the merge).

### Reminder policy: one rule instead of three conditions (R-1)

- **`max(due instant, now + 20 minutes)`**, in the project time zone, and no alarm at all when that moment would land on a different calendar day than the task date. The 23:35 cutoff and the 23:55 cap are deleted. Deliberate behaviour change: a task dated today whose time has passed now alarms at 23:5x instead of not ringing; nothing ever writes an epoch (1970) sentinel.

### Failure handling replaces the journal (R-4)

- **Per-renderer retry ladder**: each renderer records `rec.td.retry.<name> = { fails, lastFailAt, quarantined }`. The first failures retry every round, then once a day, and after the slow lane also fails the pair moves to the drawer (`quarantined`) and the operator receives **one aggregated, de-identified notification** (24h alert cooldown). Editing the task's marker or date, or changing its date, revives the pair from a clean slate. The old unattended dead-letter drawer is emptied on the first upgrade round — entries in it may only have been transient failures.

### New knob: `SYNC_CALENDAR_PROJECTION_REMINDER` (R-2, default `true`)

- **Silent projection**: with the knob set to `false`, a projected event still occupies its calendar slot but carries no popup reminder. Intended for users whose Microsoft To Do alarm already covers the task (for example iPhone users with Apple Reminders connected to Microsoft and Apple Calendar subscribed to Google, who currently receive both notifications). Flipping the knob re-converges existing events one by one through the event fingerprint; the reminders-on fingerprint is byte-identical to v0.7.5, so upgrading does not re-patch existing events.

### Fixes found while refactoring

- **Dead-letter state validation (latent since v0.7.x)**: the dead-letter entry validator applied the plain journal key whitelist, so any state that had ever produced a dead-letter entry failed its own next load with `STATE_MALFORMED`. No release had written one, so it was never observed. The whitelist now accepts `failedAt` / `reason`, and the tables are cleared by the first v0.8.0 round.

### Migration

- **State-only, no user-visible change**: a v0.7.5 state loads unchanged. The first v0.8.0 round rebuilds `rec.td` from the Microsoft side (due time first, otherwise a hand-set reminder) and drops the legacy keys; the projection fingerprints `e` / `eFp` are preserved so already-projected events are not recreated. No new configuration is required.

### Test suite

- **459 automated tests passing (100% PASS locally)**, including new suites for intake, the renderers and the retry ladder, the `{date, time}` merge unit, the projection reminder knob, and the v0.7.5 → v0.8.0 migration. Tests for the deleted mechanisms were replaced one for one; each replacement is named after the mechanism that now covers the behaviour.

## 0.7.5 — 2026-09-23

### Cross-time-zone date-only due fix (WO-5)

- **Microsoft mailbox time zone discovery**: the device-code and Advanced OAuth scope now includes `MailboxSettings.Read`. The engine reads the mailbox time zone from Microsoft Graph and requests Graph render due values in that authored zone (`Prefer: outlook.timezone`), so date-only dues arrive as predictable local midnights. Requires one fresh Microsoft authorization after upgrading; falls back to the project time zone when the mailbox has never saved a time zone or the scope is missing (v0.7.0 behavior).
- **Explicit due routing**: `googleDue_` now treats a midnight value with no UTC offset as a floating date (the calendar date is taken as-is) and everything else as a real instant projected into the project time zone, with the fail-closed unknown-zone gate preserved. Date-only dues no longer shift a day when the project time zone is west of the account zone (e.g. `America/New_York`).

### Deletion and data-integrity guards

- **Time Bridge `NONE` marker** (WO-1): `[TTS-TIME:NONE]` is now a clear-time intent — the Microsoft date is kept, `hasTime` and reminder ownership are released locally, and no epoch (`1970-01-01`) payload is ever written to either side. Documented in the deployment guide.
- **List-deletion guard chain** (WO-3): pagination now rejects malformed provider pages loudly instead of returning a silently short inventory (WO-3a); list-inventory completeness is computed from a default-list canary instead of being hardcoded true (WO-3b); the missing side of a pair is re-read by id before any list deletion finalizes, and a resurrected list blocks the deletion with `LIST_DELETE_MISSING_SIDE_RESURRECTED` (WO-3c).
- **Time Bridge knob OFF** (WO-7): disabling `SYNC_TIME_BRIDGE` now releases `hasTime` so ordinary field merge re-owns the due field, instead of freezing it out of the merge forever.
- **Excluded list names** (WO-10): the exclusion lookup uses a null-prototype map, so a list literally named `constructor` is no longer phantom-excluded.

### Reliability

- **Google 403 quota errors** (WO-6): `rateLimitExceeded` / `quotaExceeded` / `userRateLimitExceeded` (and `RESOURCE_EXHAUSTED`) now ride the 429 backoff path instead of aborting the round on the first attempt. A bare 403 stays fatal.
- **List isolation** (WO-8): a 404 while fetching one Microsoft list's tasks isolates that list instead of aborting the whole round with a `ReferenceError`.
- **Recurrence alert hygiene** (WO-12): the both-recurrence alert collapses newlines in task titles and reports opaque id previews instead of raw provider ids.

### Observability and release tooling

- **Field-conflict visibility** (WO-11): `healthCheck()` and `inspectSyncState()` now report a bounded `fieldConflicts` count (quarantined conflicts were previously invisible to operators).
- **Release validation** (WO-14): `scripts/validate.mjs` now pins the four `PUBLIC_SETUP_DEFAULTS` install-time values.
- **Docs accuracy** (WO-13): the audit no longer claims that fresh projects enable subtask synchronization; subtasks are opt-in via `SYNC_ENABLE_SUBTASKS=true`.
- **Setup wizard** (first released here; fixed on main after v0.7.0 shipped): step-3 checkmark icons toggle correctly — the pre-fix code relied on the SVG `hidden` property alone, which some browsers ignore.

### Test suite

- Expanded test coverage to 445 automated tests (100% PASS locally), including regressions for every item above and a fail-closed harness default for the pre-PATCH notes re-read (WO-9).

## 0.7.0 — 2026-09-21

### Time Bridge v2.4 (Due Time & Reminder Sync with Google Calendar Projection)

- **Bidirectional Due Time & Reminder Synchronization**:
  - Bridges the architectural gap between Microsoft To Do's native reminder/due time support and Google Tasks' date-only API limitation.
  - Splicing notes marker `[TTS-TIME:HH:mm]` (Spec §2.1): parses strict uppercase 24-hour time (`00:01`–`23:59`) from the first line of Google Tasks notes, automatically stripping the marker and preserving clean user notes.
  - Projects 30-minute timed events with `start.dateTime` onto a dedicated secondary Google Calendar (`Tasks-ToDo-Sync`), making task due times visible on Google Calendar schedules.
  - Deterministic SHA-256 event ID mapping with zero negative byte corruptions and automated completion cleanup (deletes calendar projection when task is completed or removed).
  - Tri-State Field Ownership Protocol: Google-authored tasks with notes markers take precedence; Microsoft-authored tasks take precedence when `reminderDateTime` is updated in To Do.
  - Fail-Closed Safety Knobs:
    - `SYNC_TIME_BRIDGE` (default `true`): Master switch to enable/disable Time Bridge processing entirely.
    - `SYNC_CALENDAR_PROJECTION` (default `true` in v0.7.0, changed to `false` in v0.7.5): Toggle to enable/disable Google Calendar event projection while keeping To Do reminder synchronization active.
- **Google Gemini Integration Guide**:
  - Added `docs/gemini-saved-info.md` containing prompt templates for Google Gemini Saved Info / Personalization to automatically generate `[TTS-TIME:HH:mm]` markers via natural voice/chat commands.
- **Test Suite Expansion**:
  - Expanded test coverage to 427 automated tests (100% PASS).

## 0.6.1 — 2026-09-16

### Streamlined resource projection formatting and tag labels

- Refined managed resource projection block to use clean source tags (`[Gmail]`, `[Google Docs]`, `[Google Chat]`, `[Outlook]`, `[File]`, `[Link]`) instead of redundant category headers (`Google Tasks links`) and bullet markers (`- `).
- Avoided appending raw, percent-encoded long URLs when a human-readable title or description is present, preventing clutter in plain-text task notes.
- Seamless in-place overwrite: existing managed blocks in notes are refreshed automatically during the next synchronization cycle.
- Expanded automated test coverage to 417 tests (100% PASS).

## 0.6.0 — 2026-09-16

### 3-step setup wizard, clean resource projection, and frictionless onboarding

- Added a modernized 3-step setup wizard (`Setup.html` and companion backend functions in `setup.gs`/`Code.gs`) for guided Google Tasks permissions, secretless Microsoft Device Code authorization, and one-click 10-minute trigger activation under a strict zero-dynamic-HTML security contract.
- Simplified managed resource projection delimiters from `--- tasks-todo-sync related resources (v1) ---` to clean, unversioned boundaries (`--- tasks-todo-sync ---` and `--- tasks-todo-sync end ---`). Delimiter parsing strips managed blocks before computing notes hash to preserve anti-ping-pong invariants. Legacy `(v1)` blocks are retained as ordinary user notes and are not automatically migrated or deleted.
- Preserved Advanced Entra self-managed OAuth mode alongside Personal Device Code mode for complete private self-hosting without external identity dependencies.
- Added visual `install-flow.svg` architecture diagram and concise onboarding guidance.
- Added open-source community standards: `CONTRIBUTING.md` and `.github/pull_request_template.md`.
- Expanded automated test coverage to 416 automated tests (100% PASS).

## 0.5.0 — 2026-09-16

### Subtask synchronization, resource projection, and scheduler invariants

- Expanded Apps Script runtime to 17 root-level `.gs` files (added `field-merge.gs`, `relationship-discovery.gs`, `resource-projection.gs`, `subtask-classification.gs`, and `subtask-sync.gs`).
- Added bidirectional subtask / checklist synchronization with three-way merge and conflict isolation.
- Added Microsoft-to-Google resource projection and rotating linked-resources observation scheduler with formal proofs.
- Hardened the 3 core scheduler invariants: R-completeness (fail-closed pagination), Two-round deletion with absence probe soundness, and Starvation-free rotating observation cursor.
- Calibrated the runtime budget envelope on live real accounts across two disjoint execution rounds ($R_{\text{floor}} \approx 2.44\text{s}$, $C_{\text{reconcile}} \approx 0.37\text{s/pair}$, $V_{\text{inspect}} \approx 0.521\text{s/pair}$, $W_{\text{delete}} \approx 0.385\text{s/item}$ with S2 batching).
- Added fail-closed `TIME_BUDGET_CREATE` batch entrypoint protection, `'(Untitled)'` placeholder contracts, and empty-title subtask creation guards.
- Expanded automated test coverage to 416 automated tests (100% PASS).

## 0.4.0 — 2026-09-07

- Split the Apps Script runtime into 12 root-level `.gs` files without changing public entrypoints or synchronization behavior.
- Added canonical, reverse, and deterministic shuffled VM load-order gates plus duplicate-global and deploy-set validation.
- Updated the CLI, npm package, and both private/public `.claspignore` templates to use one canonical Apps Script source set.
- Kept legacy single-file directories read-only during upgrade. Migrate through a new directory containing only a copied `.clasp.json` so the same Apps Script project and remote state are retained.
- Added bounded ordinary task-create batches of 25 with a durable per-item User Property progress sidecar (`SYNC_TASK_CREATE_PROGRESS_V1`); each completed batch is checkpointed while the round fence remains open.
- Added fail-closed recovery for uncertain creates: Google→Microsoft uses the dedicated `com.tasksTodoSync.create` extension identity, Microsoft→Google uses a temporary `<!-- tasks-todo-sync-create:<uuid> -->` notes sentinel, and cleanup waits for a positive GET verification. Zero or multiple exact candidates never trigger an automatic repost because provider POST idempotency is undocumented.
- Added guarded operator recovery through `inspectTaskCreateBatch()`, `previewTaskCreateBatchOperation()`, and `applyTaskCreateBatchOperation()`, including explicit duplicate-risk confirmation for `RELEASE_FOR_REPOST`.
- Expanded the release evidence to 279 automated tests.

## 0.3.0 — 2026-09-06

- Added a private, responsive setup page for secretless Microsoft Personal Device Code authorization, reconnection, cancellation, and disconnection.
- Kept Advanced Entra OAuth available as an explicit compatibility mode and made Personal-mode switching transactional and live-verified against Microsoft To Do.
- Added a centralized field-compatibility guide and clarified supported installation environments, the conservative 300-pair operating envelope, and the separate 600-pair stress boundary.
- Expanded authorization, packaging, and synchronization coverage to 265 automated tests.
- Pseudonymized default task and list diagnostics so automatic synchronization logs do not expose raw provider IDs.
- Recorded a real-account 600-task observation: the initial create workload stopped safely at the internal budget, converged on the following round, and then completed repeated steady-state rounds well within budget.

- Restored `LICENSE` to the standard MIT template for GitHub license detection and moved the independent-project notice to `NOTICE`.

## 0.2.2 — 2026-08-31

- Added a public roadmap item for a reusable, local Microsoft setup and recovery wizard that preserves self-hosting and keeps credentials private.
- Simplified the README license line and documented that CodeQL runs through GitHub Default setup.

## 0.2.1 — 2026-08-31

- Refined the public documentation around destination-first cross-list moves, deterministic 600-pair evidence, real-account validation boundaries, and Microsoft client-secret rotation.
- Improved the storage-pressure email with safe, end-user cleanup guidance while preserving automatic tombstone expiry and fail-closed storage behavior.

## 0.2.0 — 2026-08-30

### Compressed state and capacity validation

- Switched new `sync_state_main` generations to gzip+Base64 with a manifest-recorded codec version, UTF-8 decoded-size check, and SHA-256 integrity digest. Existing URI-encoded state remains readable and is migrated automatically on its next successful state save; malformed, truncated, or unknown generations fail closed.
- Retained only the generations needed for current operation and successful-round recovery. A state save has a bounded three-generation peak while the new candidate is promoted, so successful-round recovery does not silently consume unbounded User Properties storage.
- Changed new cross-list move-journal fingerprints to compact Base64 SHA-256 digests. Existing journals containing the canonical raw JSON fingerprint remain readable and continue to require an exact match.
- Kept the installed trigger cadence at 10 minutes. Last-write-wins now gives Google precedence for equal provider timestamps; independent provider clocks can still skew, the winner is recorded only in the execution log, and the overwritten version is not retained separately.
- Made storage-pressure alerts default to the Google account that owns and authorized the private Apps Script project. Set `ALERT_EMAIL` only when a different inbox is intended.
- Added deterministic validation with 600 tracked task pairs across synchronization, deletion, movement, recovery, pagination, and long-content scenarios. See the [engineering audit](docs/audit.md) for the measured model and limits.
- Verified the local regression suite, package checks, deterministic 600-pair validation, and `git diff --check` for this release worktree.

## 0.1.3 — 2026-08-28

### Release hardening and cross-list usability

- Added privacy-bounded persisted health errors so `healthCheck()` does not expose raw provider response bodies.
- Enabled `SYNC_ALLOW_TASK_MOVES=true` for fresh projects after bidirectional real-account validation was completed. Cross-list moves use a destination-first replacement: the new counterpart is created and verified under a durable recovery journal before the old counterpart is retired. Provider-only metadata without a cross-platform equivalent may not transfer.
- Aligned the current setup, security, audit, README, and disposable-data validation documentation with the release behavior and the simple `npx tasks-todo-sync init` flow.
- Verified the `v0.1.3` local regression suite, static validation, package dry-run validation, the packed-package smoke check, and `git diff --check`.

## 0.1.2 — 2026-08-28

### Hotfix

- Fixed state-property preflight to measure actual UTF-8 bytes, avoiding false `STATE_PROPERTY_VALUE_LIMIT` failures for Unicode state and multi-chunk mappings.
- Added Unicode and multi-chunk regression coverage, including the no-partial-write overage guard.

## 0.1.1 — 2026-08-28

### Recovery, integrity, and deployment safeguards

- Fixed `npx tasks-todo-sync init --timezone <IANA>` so non-`Asia/Taipei` time zones are applied by parsing and updating the manifest JSON rather than relying on a particular whitespace layout. The packed-package smoke check remains part of release verification.
- Added a round fence that preserves the last successful task/list-deletion baseline when an incomplete run exits; only proof from the incomplete round is discarded.
- Separated successful-round manifests from intra-round checkpoints. `restorePreviousSyncState()` now restores only a verifiable successful generation; after an upgrade, complete one successful sync before relying on restore, and legacy state without that evidence fails closed.
- Preserved Microsoft rich-text task bodies when a Google-side change affects only title, date, or completion state. A body update is limited to a changed notes text projection.
- Added bounded authorization refresh/error behavior and redacted fatal alert output. Raw state exports and recovery receipts remain sensitive private data.
- Added fail-closed pagination guards, aggregate User Properties storage-headroom checks, and privacy-bounded per-round `durationMs`, `urlFetchCalls`, and `stateSaveCalls` metrics. The final local release checks verified these guards.
- Retained public defaults of automatic list discovery, task deletion enabled, list deletion enabled, and task moves disabled. Ordinary changes normally appear within 0–10 minutes on the 10-minute trigger; two-round deletion confirmation normally settles within 10–20 minutes.
- Verified the `v0.1.1` local regression suite together with `npm run check`, `npm run smoke:package`, and `git diff --check`.

## 0.1.0 — 2026-08-26

### First stable release

- Promoted the package, CLI, validation metadata, setup guides, audit, and security policy from `0.1.0-rc.7` to the first stable `0.1.0` release. The synchronizer and private Apps Script source are unchanged by this release preparation.
- Made the two-account setup requirement explicit at the start of the public guides: each operator authorizes one Google account and one Microsoft account during setup, while the number of sign-in and consent pages depends on existing sessions and provider flows.
- Retained fresh-project defaults of automatic list discovery, `SYNC_ALLOW_DELETIONS=true`, `SYNC_ALLOW_LIST_DELETIONS=true`, and `SYNC_ALLOW_TASK_MOVES=false`. Cross-list task moves remain default-off and outside the stable scope pending real-account validation.
- Consolidated the public README so the guided `Get started` command appears once, while retaining the GitHub Issues entry point.

## 0.1.0-rc.7 — 2026-08-26

### Deployment productization

- Documented the intended first-run command, `npx tasks-todo-sync init`. The CLI uses `clasp` to create a private standalone Apps Script project, defaults to this computer's resolved IANA time zone, accepts `--timezone <IANA>` as an override, pushes the exact `Code.gs` and `appsscript.json` sources, and prints the editor URL with post-deploy steps.
- Clarified that the CLI only deploys source and prints guidance; after opening the editor, the operator must run `initializeSafeDefaults()` to fill missing Script Properties. The CLI does not execute Apps Script functions or write Script Properties.
- Kept Microsoft Entra app registration, client-secret creation, Script Properties, redirect URI setup, and Microsoft authorization manual and private. The CLI never accepts or stores Microsoft credentials or OAuth tokens.
- Documented fresh-project defaults filled by `initializeSafeDefaults()` as automatic list discovery, `SYNC_ALLOW_DELETIONS=true`, `SYNC_ALLOW_LIST_DELETIONS=true`, and `SYNC_ALLOW_TASK_MOVES=false`. Existing explicit Script Properties are preserved, including the maintainer's private all-true deployment.
- Completed bidirectional real-account validation for task and list deletion. These features remain destructive; cross-list task moves remain default-off, low priority, and unverified on a real account.
- Added a manual Apps Script fallback for environments that cannot resolve the package or for operators who want to inspect each deployment step.

## 0.1.0-rc.6 — 2026-08-23

Public prerelease tag: `v0.1.0-rc.6`. This remains a release candidate, not a stable or production-ready release.

- Replaced fingerprint-only interrupted-move adoption with a per-journal UUID and a Microsoft Graph open type extension written atomically with the destination task. Recovery uses the documented short-name extension filter only for unresolved target lists, then locally accepts only the exact `microsoft.graph.openTypeExtension.` and legacy `Microsoft.OutlookServices.OpenTypeExtension.` identities for the exact extension name, plus a valid matching UUID, destination list, unmapped task, and synchronized-field fingerprint. Bare names, suffix matches, other prefixes, missing, duplicate, edited, or unreadable evidence fail closed.
- Kept pre-rc.6 move journals readable. A legacy `created` journal with a known destination ID can finish under the existing strict rereads, while an unresolved legacy journal cannot auto-adopt or recreate a task.
- Added privacy-bounded `inspectTaskMoveJournals()`, `previewTaskMoveJournalOperation()`, and `applyTaskMoveJournalOperation()` operations for guarded resume, cancel, and reconcile workflows. Preview tokens bind the normalized action, journal reference/revision, candidate reference, confirmation, and live evidence. Apply requires an exact read-back of the newly serialized private before-image receipt and changes only local journal state; provider mutation remains the next `syncAll()` responsibility.
- Added task-move health observability with bounded phase/reason counts. Blocked or legacy journals now make `healthCheck()` unhealthy without exposing provider IDs, task content, or correlation values.
- Changed the installed Apps Script trigger from 15 to 10 minutes. Apps Script still has a six-minute single-execution limit; this project budgets 5.25 minutes and adds a 45-second internal reserve before destructive journal revalidation, durable save, and provider mutation. Time-budget exits retain durable journals, roll back volatile current-round confirmations, and restart a complete inventory on the next run because no persistent page cursor, delta token, or shard checkpoint exists.
- Documented Microsoft-origin move behavior: with task deletion disabled the new-ID and old Google counterparts can remain as two tasks; with deletion enabled the old counterpart normally converges after a later complete confirmation round.
- Expanded local regression coverage for fully-qualified correlation identity, crash recovery without duplicate POST, intent-bound preview tokens, exact receipt read-back, destructive fake-clock budget boundaries, legacy compatibility, privacy, health, trigger cadence, and timeout wording.
- Public destructive-feature defaults remain `false`.

## 0.1.0-rc.5 — 2026-08-22

Public prerelease tag: `v0.1.0-rc.5`. This is an observability-focused release candidate, not a stable or production-ready release.

- Added structured `pendingMoves[]` data to the read-only move preview, while retaining the human-readable `actions[]` and `warnings[]` output.
- Added per-candidate metadata-loss reporting that distinguishes observed Microsoft task fields from relationships that the current inventory does not expand.
- Added deterministic, privacy-bounded dry-run assertions and a disposable-list validation runbook; no real account is intentionally throttled.
- Public destructive-feature defaults remain `false`.

## 0.1.0-rc.4 — 2026-08-22

Public prerelease tag: `v0.1.0-rc.4`. This is a release candidate, not a stable or production-ready release.

- Reworked Google-origin cross-list movement into a guarded create-before-delete transaction with a durable `taskMoveJournal`.
- Added interrupted-create recovery: one exact destination match is adopted, ambiguous matches fail closed, and an uncertain result is observed across two inventory rounds before a create retry.
- Added move-versus-edit protection before mutation and a fresh Microsoft source reread before deletion. A newer or concurrently changed Microsoft task is preserved and reported as a conflict.
- Decoupled `SYNC_ALLOW_TASK_MOVES` from general task-deletion propagation. Google-origin movement can be tested without enabling ordinary missing-task deletion.
- Added fail-closed handling for the unusual same-ID Microsoft cross-list observation and a read-only move preview in `dryRunReport()`.
- Documented provider-ID replacement and the Microsoft-only metadata that cross-provider movement cannot preserve.
- Public destructive-feature defaults remain `false`; the maintainer's private Apps Script settings are not repository defaults.

## 0.1.0-rc.3 — 2026-08-22

Public prerelease tag: `v0.1.0-rc.3`. This is a release candidate, not a stable or production-ready release.

- Historical pre-rc.4 behavior: added bidirectional cross-list convergence using delete-and-recreate semantics instead of preserving provider task IDs.
- Google-origin moves retire the old Microsoft mapping, recreate the counterpart in the newly mapped list, and tombstone the old Microsoft task ID.
- Microsoft-origin moves converge through the existing new-task path plus two-round deletion confirmation for the old counterpart.
- Added regression coverage for both move directions, retry after an already-missing source counterpart, and complete deletion-state cleanup.
- Public destructive-feature defaults remain `false`; personal operators can opt in after disposable-data testing.

## 0.1.0-rc.2 — 2026-08-22

Public prerelease tag: `v0.1.0-rc.2`. This is a release candidate, not a stable or production-ready release.

- Added safe setup helpers: `initializeSafeDefaults()` sets the four setup defaults without overwriting unrelated Script Properties, and `setupStatus()` reports configuration and trigger readiness without revealing credentials.
- Added schema 3 handling for the two-sided custom-list deletion lifecycle and the separate `SYNC_ALLOW_LIST_DELETIONS` safety switch. It requires auto-mode provenance, complete two-round evidence, exact task mappings/fingerprints, a pre-delete reread, and a durable per-pair journal.
- Kept task deletion, list deletion, and task moves independently disabled by default. Task and list deletion code existed, but validation against destructive account data was still pending; task moves remained safely unavailable because no recoverable move journal existed.
- Tightened auto list discovery: existing ID mappings take precedence; default lists pair by platform identity; only unique same-name custom lists pair automatically; excluded, shared, non-owned, unknown, and Flagged Emails lists are not candidates.
- Added public-RC documentation, MIT licensing, release metadata, and a pinned CI matrix for Node.js 22 and 24.
- Recorded staging evidence for static checks, the local test suite, matching Apps Script source/manifest, a successful trigger, and a healthy status with no reported issues. This evidence did not make the project production-ready.

## 0.1.0-rc.1 — 2026-08-15

`0.1.0-rc.1` was a private candidate only. It was never a public Git tag or public release.

- Converted the original Markdown implementation into a `clasp`-managed Google Apps Script project with static checks and local regression tests.
- Fixed invalid Properties API usage, Microsoft task/list ID mix-ups, manifest/library configuration, and trigger scope coverage.
- Added bounded task deletion handling, safe auto/explicit list pairing, state export/previous-generation recovery, and list fault repair safeguards.
- Added initial deployment and security guidance while retaining the RC boundary.
