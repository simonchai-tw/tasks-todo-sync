# Deployment guide

## Scope and release boundary

This guide is the operational source of truth for the personal Google Apps Script synchronizer. A private Apps Script trigger runs every 10 minutes; GitHub hosts the source and release history. Fresh projects enable automatic list discovery, task deletion, list deletion, and cross-list task moves. Existing explicit Script Properties are preserved. See the [changelog](../CHANGELOG.md) for history and the [engineering audit](audit.md) for evidence and limits.

Google and Microsoft authorization are separate sign-ins. The CLI deploys source only; Google consent, private web-app deployment, Microsoft authorization, and validation remain manual and private.

Supported environment: initial installation and source updates require a Windows, macOS, or Linux desktop/laptop with Node.js 22+, a terminal, and a modern browser. Chromebook Linux is best effort. npm installation is not supported on phones; the Microsoft connection wizard remains mobile-responsive for reauthorization. See the [field compatibility matrix](field-compatibility.md) for the canonical field boundary.

## Productized `init` flow

Use Node.js 22 or later:

```bash
npx tasks-todo-sync init
```

The CLI uses `clasp` to create a private standalone Apps Script project, apply the computer's IANA time zone (or `--timezone <IANA>`), push the exact release sources, and print the editor URL and remaining steps. Open the URL, select `initializeSafeDefaults`, and click **Run**. The CLI does not open the editor, execute Apps Script functions, write Script Properties, or accept, store, print, or transmit Microsoft credentials or OAuth tokens.

Fresh-project values are:

| Key | Value |
| --- | --- |
| `SYNC_LIST_DISCOVERY_MODE` | `auto` |
| `SYNC_ALLOW_DELETIONS` | `true` |
| `SYNC_ALLOW_LIST_DELETIONS` | `true` |
| `SYNC_ALLOW_TASK_MOVES` | `true` |

Subtask and checklist synchronization is a core engine capability; it cannot be disabled. The former `SYNC_ENABLE_SUBTASKS` property is ignored if it remains from an older installation.

`initializeSafeDefaults()` fills missing values and preserves explicit existing values. If the published package cannot be resolved, use the [manual Apps Script fallback](#manual-apps-script-fallback).

## Choose a Microsoft authorization mode

The two modes use the same synchronization engine and store OAuth tokens in the deploying user's private Apps Script `UserProperties`.

| Mode | Intended use | Entra app, secret, and redirect URI |
| --- | --- | --- |
| **Personal Device Code** | Recommended fresh setup for a **personal** Microsoft account. Work or school (organizational) accounts are **not** supported in this mode | Uses the project's shared public client ID; no client secret or redirect URI |
| **Advanced self-managed Entra** | Existing installations, **organization accounts**, or operators who require their own app registration | Requires your own client ID, client secret, and web redirect URI |

An explicit valid `MS_AUTH_MODE` wins. Without that property, an installation that already contains `MS_CLIENT_ID` or `MS_CLIENT_SECRET` stays in Advanced mode. A fresh installation with neither property uses Personal mode. Invalid explicit values fail closed. Existing Advanced credentials are not deleted or migrated when Personal authorization is attempted.

The shared Personal-mode client ID is a public application identifier, not a credential. It may appear in source code. Access tokens, refresh tokens, and the temporary Device Code Flow `device_code` remain in the user's private Apps Script property store and are never returned by the setup UI.

## Personal Device Code authorization (recommended)

Personal mode supports personal Microsoft accounts and requests delegated `Tasks.ReadWrite`, `MailboxSettings.Read` (mailbox time zone), and `offline_access`. The Microsoft password is entered only on Microsoft's official site; Tasks–To Do Sync and the Apps Script web app never request or receive it.

### Deploy the private setup web app

1. Open the Apps Script editor printed by `npx tasks-todo-sync init`.
2. Click **Deploy → New deployment**.
3. Beside **Select type**, click the gear, then select **Web app**.
4. Enter a description such as `Private setup`.
5. Set **Execute as** to **Me**.
6. Set **Who has access** to **Only myself**. Do not make the setup page public.
7. Click **Deploy**. If Google asks for permission, review the scopes, click **Allow**, and return to the deployment dialog.
8. Copy and open the **Web app URL**. Keep it private.

On the setup page, click **Connect**. The page displays a short `user_code`, Microsoft's official verification address, and an expiry. Microsoft's current Device Code endpoint returns `https://www.microsoft.com/link`; the implementation also accepts Microsoft's legacy `https://microsoft.com/devicelogin` and `https://www.microsoft.com/devicelogin` addresses. Click **Open Microsoft sign-in** and continue only when the displayed HTTPS address exactly matches one of those official Microsoft URLs. Enter the code and complete Microsoft consent. Return to the setup page; it polls at Microsoft's required interval and reports completion without displaying OAuth tokens or the private `device_code`.

From v0.7.5 the consent screen lists a second permission line, **Mail box settings** (`MailboxSettings.Read`), next to the existing **To-Do tasks** line. Microsoft's consent page may render only the first item with a visible checkmark; this is Microsoft's rendering, and accepting the consent grants the listed permissions (verified on a live test account: the granted scope record included `MailboxSettings.Read` after accepting this screen).

If you prefer the Apps Script editor instead of the web page, run `startAuthorization()` to begin or resume the same Personal flow, then follow the bounded address and one-time code returned by the function (and displayed by the private Setup web app; verification codes and URLs are not printed to execution logs). Do not copy property values or provider responses into bug reports.

Authorization is transactional: the active mode changes to `personal_device` only after a complete token response, including a refresh token, has been stored. A cancelled, declined, expired, or failed attempt leaves an existing Advanced installation active.

### Reauthorize Personal mode

Normal access-token renewal is automatic and does not require a secret rotation. If Microsoft consent is revoked, the refresh token becomes invalid, or `setupStatus()` reports `MICROSOFT_PERSONAL_AUTH_REQUIRED`, open the private web-app URL and connect again. The sync remains stopped until authorization succeeds. To abandon only an in-progress code, click **Cancel** or run `cancelPersonalMicrosoftAuthorization()`; this does not erase a working authorization. Click **Disconnect** or run `forgetPersonalMicrosoftAuthorization()` only when you intentionally want to remove the stored Personal-mode tokens. It does not delete Advanced Script Properties.

After upgrading to v0.7.5 or later, complete one fresh Microsoft authorization: the requested scope set now includes `MailboxSettings.Read`, and a token from an older authorization does not carry it. The sync engine falls back safely either way — if the mailbox has never saved a time zone, or the scope is missing, the request keeps using the project time zone exactly like v0.7.4. To activate the cross-time-zone date fix, set a time zone once in Outlook on the web settings (a mailbox that never saved one reports none to Microsoft Graph).

After source updates that change the setup page, open **Deploy → Manage deployments**, edit the private web-app deployment to use the new version, and click **Deploy**. Preserve **Execute as: Me** and **Who has access: Only myself**.

## Advanced self-managed Entra authorization

Create the app registration in a Microsoft Entra tenant you can administer. The account that owns the app registration may be different from the Microsoft account whose To Do data you later authorize.

> **No Entra tenant yet?** A new Outlook.com, Hotmail, or Live account may not have access to **App registrations**. First create or join a tenant by following [Microsoft's Entra tenant setup guide](https://learn.microsoft.com/en-us/entra/fundamentals/create-new-tenant). Microsoft may require identity verification, including a phone number or payment method, during account setup. Tasks–To Do Sync uses Entra only to configure OAuth; it does not deploy or require paid Azure compute resources.

1. Choose the personal-account audience, or organization-and-personal only when both are required.
2. Add delegated Microsoft Graph permissions `Tasks.ReadWrite` and `MailboxSettings.Read`. Do not add application permissions or `User.Read`; `offline_access` is requested by the program's OAuth flow.
3. Create a client secret and copy its **Value**, not its ID. Keep it private.
4. In Apps Script **Project Settings → Script Properties**, add `MS_AUTH_MODE=advanced_entra`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, and optionally `MS_TENANT_ID` and `ALERT_EMAIL`.
5. Run `showRedirectUri()`. Add the displayed address in Entra **Authentication → Web → Redirect URI**.
6. Run `startAdvancedAuthorization()`, open its returned `authorizationUrl` (or use `authCallback`), and sign in to Microsoft. `startAuthorization()` is also mode-aware and follows the active configuration.

Google Tasks natively stores date-only due dates. With Time Bridge enabled (default), task due times and Microsoft To Do reminders synchronize bidirectionally.

## Rotate an Advanced-mode Microsoft client secret

If the tenant UI or policy permits it, create secrets with a 24-month expiry and set a private calendar reminder 30 days before expiry. Rotate with overlap:

1. Before expiry, create a second secret in Entra. Copy its **Value**, not its Secret ID, and keep the old secret active.
2. Replace only `MS_CLIENT_SECRET` in Apps Script **Project Settings → Script Properties**.
3. Wait for any running sync to finish; optionally run `deleteSyncTriggers()` while rotating.
4. Run `resetMicrosoftAuthorization()`, then `startAuthorization()`. Open the URL and complete Microsoft sign-in and consent.
5. Run `setupStatus()` and a small manual `syncAll()` to verify the new authorization.
6. If the trigger was removed, run `createTrigger()` again. After successful verification, delete the old Entra secret.

Rotation does not change the client ID, redirect URI, mappings, tombstones, move or deletion journals, Google authorization, or required Graph permissions. If the old secret has already expired, follow the same procedure; synchronization remains paused until the new authorization succeeds.

## OAuth scopes

Everything the engine asks for, why it asks, and whether you can live without it.

**Google** (granted once, on the Apps Script consent screen):

| Scope | Why it is needed | Can you decline it? |
| --- | --- | --- |
| `.../auth/tasks` | Read and write Google Tasks — the core sync surface | No |
| `.../auth/calendar` | Create and update events on the dedicated secondary `Tasks-ToDo-Sync` calendar that the engine itself creates. Nothing is written to your primary calendar | Only by turning calendar projection off — but the scope is requested either way, because the manifest is static. Set `SYNC_CALENDAR_PROJECTION=false` after install if you do not want the events |
| `.../auth/script.external_request` | Call the Microsoft Graph API from Apps Script | No |
| `.../auth/script.send_mail` | Send alert emails to the deploying account | No (alerts degrade to execution-log lines) |
| `.../auth/script.scriptapp` | Create and manage the 10-minute `syncAll` trigger | No |
| `.../auth/userinfo.email` | Resolve the alert recipient when `ALERT_EMAIL` is not set | No |

**Microsoft** (Personal mode; Advanced mode requests the same delegated task scope through your own app registration):

| Scope | Why it is needed | Can you decline it? |
| --- | --- | --- |
| `Tasks.ReadWrite` | Read and write Microsoft To Do tasks and checklists | No |
| `MailboxSettings.Read` | Read the mailbox time zone so date-only due dates survive cross-time-zone setups | Only by declining it on the consent screen; date-only dues then assume the project time zone |
| `offline_access` | Keep a refresh token so the 10-minute rounds run unattended | No |

The web app itself is deployed with **access = MYSELF**: only the deploying Google account can reach it, and side-effecting actions accept POST requests only.

## Troubleshooting: "This app is blocked" on personal Google accounts

Google increasingly restricts sensitive OAuth scopes (`calendar`, `tasks`, `script.external_request`) on Apps Script's default unmanaged Google Cloud project. On a personal `@gmail.com` account, authorizing the script may stop with **"This app is blocked"** instead of showing **Advanced → Go to project → Allow**.

Link your private Apps Script project to your own standard Google Cloud project in **Testing** mode (completely free, no credit card or billing required):

1. Open [Google Cloud Console](https://console.cloud.google.com/), create a standard project (for example `tasks-todo-sync-private`), and copy its **Project number** (do not enable billing).
2. Open **Google Auth Platform → Audience** (or **APIs & Services → OAuth consent screen**), choose **External**, and keep the publishing status set to **Testing**.
3. Under **Test users**, add your own personal Gmail address.
4. In **APIs & Services → Enabled APIs & services**, enable **Google Tasks API** and **Google Calendar API**.
5. In the Apps Script editor, open **Project Settings → Google Cloud Platform (GCP) Project → Change project**, paste the **Project number**, click **Set project**, and re-run authorization (**Advanced → Go to project → Allow**).

## Time Bridge: Due times, reminders, and calendar projection

Google Tasks natively supports due dates without a time-of-day component. **Time Bridge** bridges this architectural gap:

1. **Microsoft → Google**: a due time or reminder set in Microsoft To Do is adopted as the task's canonical time and, with calendar projection enabled, becomes a 30-minute timed event (`start.dateTime`) on the dedicated secondary Google Calendar titled `Tasks-ToDo-Sync`. Google Tasks itself only ever carries the date.
2. **Google → Microsoft**: tasks authored in Google Tasks can include an optional temporary time marker on the very first line of their notes (e.g., `[TTS-TIME:15:30]`). Time Bridge reads the marker once, records the time in sync state, sets the Microsoft due time and reminder, and automatically splices the marker out of the notes. After that the recorded time is the source of truth, so editing the marker again is how you change it.
3. **Alarm policy**: the Microsoft reminder is set to `max(due time, now + 20 minutes)` in the project time zone, and is not set at all when that moment would fall on a different calendar day than the task date. A timed task therefore always alarms, even when its time has already passed today.
4. **Voice & Assistant Capture**: To automatically generate `[TTS-TIME:HH:mm]` markers when creating tasks via voice or chat (e.g., Android "Hey Google", Gemini mobile app, or Gemini web), see the [Google Gemini Saved Info Guide](gemini-saved-info.md).

### Configuration knobs

Time Bridge includes three fail-closed configuration properties in **Project Settings → Script Properties**:

| Key | Default | Description |
| --- | :---: | --- |
| `SYNC_CALENDAR_INTAKE` | `true` | When `true` (default), a time edit made on the engine's projected Google Calendar event is read back into the task and its Microsoft counterpart. Set to `false` to keep Calendar projection strictly one-way. |
| `SYNC_CALENDAR_PROJECTION` | `true` | When `true` (default), timed tasks are projected to the secondary `Tasks-ToDo-Sync` Google Calendar. When `false`, Microsoft To Do due times and reminders still synchronize; no calendar events are written, and existing events are left alone. |
| `SYNC_CALENDAR_PROJECTION_REMINDER` | `false` | When `true`, projected events also carry a popup reminder, so a task can ring from both Microsoft To Do and Google Calendar. The default (`false`) keeps the projected event visible but silent — the Microsoft-side alarm is the only one. Changing it re-converges existing events one by one. |

Time Bridge itself is a core engine capability; the former `SYNC_TIME_BRIDGE` master switch is gone and a stale property is ignored if present.

### iPhone / Apple Reminders users

If you use **Apple Reminders** connected to your Microsoft account **and** Apple Calendar subscribed to Google Calendar, both the Microsoft To Do alarm and the projected event's popup can fire for the same task. The defaults already prevent this — projection is on but its popup reminder is off — so the out-of-the-box setup rings once, from Microsoft To Do. If you previously turned the popup on, set `SYNC_CALENDAR_PROJECTION_REMINDER=false` to make the projected event silent again, or unsubscribe from the `Tasks-ToDo-Sync` calendar on the device that should not ring.

## First validation and scheduling

1. Run `setupStatus()` and resolve unexpected configuration or authorization results. Confirm that the reported Microsoft mode is the one you intended. A first Google consent screen may show **Advanced → Go to project → Allow**; managed accounts may require administrator approval.
2. Run `dryRunReport()` and review warnings, exclusions, faults, list pairing, and `pendingMoves[]`. It is read-only and point-in-time.
3. Create a small disposable test list and run `syncAll()` twice. Confirm pairing and the expected two-round deletion safeguards.
4. Run `createTrigger()` and use `healthCheck()` to confirm the 10-minute schedule.

## Runtime and capacity boundary

Apps Script permits at most six minutes per execution. The script budgets 5.25 minutes, leaving a 45-second platform reserve. Destructive task, list, and move-journal paths reserve additional time before live revalidation, durable journal writes, or remote deletion. A global lock skips overlapping invocations. Ordinary changes normally appear in 0–10 minutes; operations requiring two complete confirmation rounds normally settle in 10–20 minutes.

Pagination uses bounded page-token and page-count guards and fails closed on repeated tokens, unreasonable page counts, or insufficient execution time. A time-budget exit starts a complete inventory on the next trigger; no page cursor, delta token, or shard checkpoint is persisted. See the [audit](audit.md) for the measured storage model and exact limits.

## Cross-list moves

Cross-list moves use a destination-first replacement: the new counterpart is created and verified under a durable recovery journal before the old counterpart is retired. Provider IDs change, and provider-only metadata without a cross-platform equivalent may not transfer.

For a Google-origin move, the durable move journal is written before the destination Microsoft task is posted. The destination task receives a correlation extension; recovery accepts only the exact supported extension identities, name, UUID, target list, and fingerprint. The destination is read back and verified before the old Microsoft counterpart is retired. A changed source, incomplete inventory, ambiguous marker, or multiple candidate stops safely.

For a Microsoft-origin move, the new Google counterpart is created first. Retirement of the old Google counterpart follows the ordinary two-round deletion confirmation and live-revalidation path; a temporary duplicate is expected while that evidence accumulates. With task deletion disabled, the old counterpart remains by design.

Moves project the supported title, plain-text notes, date-only due date, and completion state. Provider-only metadata without a cross-platform equivalent may not transfer. `dryRunReport()` does not expand attachment, checklist, linked-resource, or unrelated extension relationships; uninspected is not the same as absent.

## Task-create recovery runbook

Ordinary unmapped task creates run in same-direction batches of at most 25 items (`TASK_CREATE_BATCH_SIZE = 25`). Per-item progress is kept in the User Property `SYNC_TASK_CREATE_PROGRESS_V1`; every completed batch is persisted while the round fence remains open, so a time-budget exit can continue without reposting completed items.

The two provider paths use different recovery evidence:

- Google→Microsoft creates carry the dedicated extension identity `com.tasksTodoSync.create`. Recovery accepts only one exact supported normalized extension ID with the matching UUID in the intended destination list.
- Microsoft→Google creates append `<!-- tasks-todo-sync-create:<uuid> -->` to the temporary Google notes projection. The sentinel is removed only after the update succeeds and a positive GET confirms that it is absent.

Provider APIs do not document POST idempotency. If recovery finds zero or multiple exact candidates, it stops fail-closed and does not automatically repost the uncertain create.

Use the operator surface only when a create batch is held for recovery:

1. Privately preserve an `exportRawSyncState()` backup first, then run `deleteSyncTriggers()` to pause the trigger. Keep the backup and all operation values private; do not put provider IDs, task content, or secrets in tickets or examples.
2. Run `inspectTaskCreateBatch()` and record its private `batchId`, item `index`, phase, boundary, and evidence.
3. Set the Script Property `SYNC_TASK_CREATE_OPERATION_JSON` with the required private fields. Use `RESOLVE_EXISTING` with the exact `batchId`, `index`, and one verified `destinationId` when one exact destination exists. Use `RELEASE_FOR_REPOST` with the exact `batchId`, `index`, and confirmation `I_UNDERSTAND_DUPLICATE_RISK_RELEASE_FOR_REPOST` only when the destination is confirmed absent and accepting duplicate risk is intentional.
4. Run `previewTaskCreateBatchOperation()`. Continue only when it returns `ok: true`; copy its opaque `previewToken` into the same operation JSON.
5. Run `applyTaskCreateBatchOperation()`. The helper changes only the private progress sidecar; the next `syncAll()` performs the bounded recovery. Reinspect the batch and run `healthCheck()` before recreating the trigger.

`RESOLVE_EXISTING` is accepted only for one exact live candidate. `RELEASE_FOR_REPOST` is deliberately explicit and is never a general retry switch. A stale preview, active sync fence, malformed sidecar, changed evidence, or ambiguous candidate remains blocked.

## Move-journal operations runbook

Use this only when `healthCheck()` reports a blocked legacy move journal. These helpers do not create, update, or delete provider tasks; provider mutation remains deferred to a later verified `syncAll()`.

1. Run `deleteSyncTriggers()` and preserve a private `exportRawSyncState()` copy.
2. Run `inspectTaskMoveJournals()`. Use its opaque `journalRef`, `revision`, bounded reason, phase, and evidence flags; never share IDs, content, or UUIDs.
3. Set `SYNC_TASK_MOVE_OPERATION_JSON` to an object such as `{"action":"resume","journalRef":"moveJournal_…","revision":"moveRevision_…"}`. Supported actions are `resume`, `cancel`, and `reconcile`.
4. Run `previewTaskMoveJournalOperation()`. Apply only an `ok=true` preview whose opaque token and intent still match.
5. Run `applyTaskMoveJournalOperation()`. It takes the global lock, rejects an active sync fence, rereads both providers, validates live evidence, and requires private before-image receipt read-back. It performs no provider mutation.
6. Run `inspectTaskMoveJournals()` and `healthCheck()`, review the result, run one manual `syncAll()`, and recreate the trigger.

Never clear `taskMoveJournal`, edit provider IDs, force-import state, or use cancel as blind cleanup. Missing-source, changed-source, move-versus-edit conflicts, and ambiguous winners remain fail closed unless one exact operation is supported by live evidence.

## Upgrade from a single-file deployment

The CLI deliberately refuses to rewrite an existing directory that still contains the old single `Code.gs` deployment. To retain the same Apps Script project and its Script/User Properties state:

1. Create a new empty local directory.
2. Copy only `.clasp.json` from the old directory into the new directory. Verify its Script ID is the intended private project; never publish this file.
3. Run `npx tasks-todo-sync init --target <new-directory>` from the parent directory.
4. Keep the old directory as a private backup until the multi-file source has been pushed and both `healthCheck()` and `dryRunReport()` have been reviewed.

The copied Script ID points the new local directory at the same Apps Script project. Replacing project source does not erase Script Properties or User Properties, but always review the exact target and deployable file set before pushing.

## Manual Apps Script fallback

Use this route when the package cannot be resolved or when each deployment step must be reviewed manually:

```bash
npx --yes @google/clasp@3.4.0 login
npx --yes @google/clasp@3.4.0 create --title "Tasks-ToDo Sync staging" --type standalone
npx --yes @google/clasp@3.4.0 pull
npx --yes @google/clasp@3.4.0 push
```

Keep a private backup before `pull` or `push`, review the complete canonical `.gs` source set and `appsscript.json`, and verify the intended private project in `.clasp.json`. Run `setupStatus()` and `dryRunReport()` before creating a trigger.

## Source and sync-state rollback

Source rollback does not roll back mappings, tombstones, move/deletion journals, or OAuth state. Before changing source, privately run `inspectSyncState()` and `exportRawSyncState()`. Restore only a separately committed successful generation with `restorePreviousSyncState()`; it refuses an active sync fence, active mutation journal, or missing tombstone evidence. It never restores an intra-round checkpoint. After an upgrade, verify one successful sync before relying on restore. After any restore, run `dryRunReport()` and review it before resuming.

Legacy URI-encoded state is read compatibly and migrates to gzip+Base64 with codec metadata and SHA-256 integrity on the next successful save. A failed or corrupt read is not rewritten. New move-journal fingerprints use Base64 SHA-256; legacy canonical raw JSON fingerprints remain readable only on exact match.

## Release readiness checklist

- [ ] The packed `npx tasks-todo-sync init` flow or the manual fallback was exercised in a disposable private project.
- [ ] The intended IANA time zone, editor URL, Microsoft authorization mode, and authorization were verified privately.
- [ ] Personal mode, when used, has a private web app with **Execute as: Me** and **Who has access: Only myself**; Advanced mode, when used, has the intended private Script Properties and Entra redirect URI.
- [ ] Two staging `syncAll()` runs and `dryRunReport()` were reviewed with no unexpected changes.
- [ ] Trigger cadence, deletion safeguards, move-journal recovery, state migration, and rollback boundaries are understood.
- [ ] The [engineering audit](audit.md) was reviewed for evidence and limitations.

## Time Bridge marker reference

The Time Bridge reads a single marker on the first line of a Google Task's notes field.

| Marker | Behavior |
| --- | --- |
| `[TTS-TIME:HH:MM]` | Sets the task's canonical time to `HH:MM` (project time zone), writes the Microsoft due time and reminder, and (when calendar projection is enabled) projects a 30-minute Google Calendar event. The marker is consumed once and spliced out. `00:00` is rejected (ambiguous with date-only midnight). |
| `[TTS-TIME:NONE]` | **Clear-time intent.** Keeps the existing date on Microsoft To Do unchanged and clears the recorded time locally only. No Microsoft PATCH is issued and no epoch (1970) date is ever written. The marker is spliced out of the notes after processing. |

Full-width brackets (`［`, `］`) and full-width colon (`：`) are accepted. The marker must appear on line 1; a marker on any subsequent line is rejected fail-closed.
