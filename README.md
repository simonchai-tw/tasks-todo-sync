<div align="center">
  <img src="docs/assets/tasks-todo-sync-hero.svg" width="100%" alt="Tasks–To Do Sync connects Google Tasks with Microsoft To Do through a private Google Apps Script bridge">
</div>

<h1 align="center">Tasks–To Do Sync</h1>

<p align="center">
  <strong>Keep Google Tasks and Microsoft To Do in one seamless loop.</strong><br>
  A private, self-hosted bridge that keeps your daily tasks effortlessly in sync across both ecosystems.
</p>

<p align="center">
  <a href="https://simonchai-tw.github.io/tasks-todo-sync/"><img src="https://img.shields.io/badge/website-online-2dd4bf?style=flat-square" alt="Website"></a>
  <a href="https://github.com/simonchai-tw/tasks-todo-sync/actions/workflows/ci.yml"><img src="https://github.com/simonchai-tw/tasks-todo-sync/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/simonchai-tw/tasks-todo-sync/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/simonchai-tw/tasks-todo-sync/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
  <a href="https://www.npmjs.com/package/tasks-todo-sync"><img src="https://img.shields.io/npm/v/tasks-todo-sync?style=flat-square" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/simonchai-tw/tasks-todo-sync?style=flat-square&v=2" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runtime-Google%20Apps%20Script-4285F4?style=flat-square" alt="Google Apps Script">
</p>

<p align="center">
  <a href="#why-it-matters">Why it matters</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#what-stays-in-sync">Features</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/quick-start.md">Quick start</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="https://github.com/simonchai-tw/tasks-todo-sync/graphs/contributors">Contributors</a>
</p>

---

> **Microsoft To Do retires on June 30, 2027.** Personal accounts get no official replacement and no automatic migration. This engine is a gradual way out: keep To Do and Google Tasks in continuous two-way sync, keep using To Do until the day it closes, and by then Google Tasks is already a complete, live copy. No export, no cutover day.
>
> Read the [migration guide](https://simonchai-tw.github.io/tasks-todo-sync/migration-guide.html), or the engineering write-up: [Migrating with a sync engine instead of an export](https://dev.to/simonchaitw/microsoft-to-do-dies-in-2027-i-am-migrating-with-a-sync-engine-instead-of-an-export-13lo). After To Do, the Microsoft leg of the engine is being replaced with an open-standard CalDAV provider, so the bridge keeps living.

## Why it matters

Your tasks do not always begin in the same app.

- Ask [Gemini to add a task](https://support.google.com/gemini/answer/15230285) while you are using Android.
- Turn [an email into a task](https://support.google.com/tasks/answer/7675838) without leaving Gmail.
- Create a To Do from a file in [Microsoft 365 Copilot](https://support.microsoft.com/en-us/microsoft-365-copilot/create-a-to-do-for-a-file-in-the-microsoft-365-copilot-app), then find it in To Do or Outlook.
- Keep using an existing Microsoft-connected [Apple Reminders](https://support.apple.com/en-lamr/guide/iphone/iph8739025dd/ios) workflow on your iPhone, iPad, or Mac.

Google and Microsoft each make this easy inside their own ecosystem. The missing piece is the connection between **Google Tasks** and **Microsoft To Do**.

Tasks–To Do Sync adds that connection. A task captured on one side can follow you to the other—without sending your task data through a hosted sync service.

## How it works

<p align="center">
  <a href="docs/assets/ecosystem-loop.svg">
    <img src="docs/assets/ecosystem-loop.svg" width="100%" alt="Tasks–To Do Sync connects Google Tasks and Microsoft To Do while native integrations extend the workflow across Google, Microsoft 365, and Apple devices">
  </a>
</p>

1. **Capture in Google.** Gemini, Gmail, Android, and other Google experiences can place work in Google Tasks.
2. **Sync through your own project.** A private Google Apps Script installation keeps Google Tasks and Microsoft To Do aligned in both directions.
3. **Continue in Microsoft.** Use the synchronized tasks in Microsoft To Do and the Microsoft 365 experiences already connected to it. If your Microsoft account is part of your Apple Reminders setup, that existing connection can keep your Apple devices in the same personal workflow.

Tasks–To Do Sync directly synchronizes Google Tasks and Microsoft To Do; the surrounding Google, Microsoft 365, and Apple workflows continue through their existing native integrations.

The private trigger runs every 10 minutes. Ordinary changes normally appear within 0–10 min. Some guarded operations may take an additional sync cycle to settle.

## What stays in sync

| Capability | Direction | Notes |
|---|:---:|---|
| Create and edit tasks | Google ↔ Microsoft | Changes can begin on either side |
| Complete and reopen | Google ↔ Microsoft | Completion state follows the task |
| Notes | Google ↔ Microsoft | Plain-text projection; edits merge line by line, so changes made on both sides survive |
| Due dates, times & reminders | Google ↔ Microsoft | Bidirectional: Microsoft reminder time ↔ Google Tasks notes marker `[TTS-TIME:HH:mm]` + dedicated Google Calendar projection |
| Subtasks & checklists | Google ↔ Microsoft | Keep task hierarchies and checklist items aligned; enabled by default since v0.8.1 |
| Personal lists | Google ↔ Microsoft | Eligible lists are discovered and paired automatically |
| Recurring tasks | Google ↔ Microsoft | Each app keeps generating its own series; the engine keeps the tasks themselves in step |
| Calendar time edits | Google Calendar → tasks | A time edit on the projected event flows back into the paired task and on to the other side |
| Delete tasks and lists | Google ↔ Microsoft | Enabled by default with confirmation and recovery records |
| Move tasks between lists | Google ↔ Microsoft | Enabled by default with a durable move journal and live revalidation |

See the [field compatibility matrix](docs/field-compatibility.md) for verified projections, provider-specific or unverified fields, and planned research.

## A sync engine, not a chain of recipes

General automation platforms such as [Zapier](https://zapier.com/apps/google-tasks/integrations/microsoft-todo) and [Make](https://www.make.com/en/integrations/microsoft-to-do) can connect Google Tasks and Microsoft To Do through configurable triggers and actions. That flexibility is useful when every workflow is different. Keeping two task systems aligned, however, is a state problem—not just a “when this happens, do that” recipe.

- **One stateful loop.** Lists and tasks keep stable mappings across both services instead of relying on unrelated one-way automations.
- **The full task lifecycle.** Creation, edits, completion, reopening, due dates, lists, and guarded deletion are handled together so one event does not start an automation loop or resurrect old work.
- **Built for these two services.** Conflict checks, recovery journals, rename handling, and tombstones address the failure modes of task synchronization directly.
- **Owned by you.** The engine, credentials, and state stay in your Google Apps Script project. There is no Tasks–To Do Sync subscription, hosted account, or task database.

The synchronization engine is covered by 808 automated tests, GitHub CI, CodeQL, and real-account validation. Detailed reliability evidence and runtime boundaries are documented in the [engineering audit](docs/audit.md).

## Get started

<p align="center">
  <a href="docs/assets/install-flow.svg">
    <img src="docs/assets/install-flow.svg" width="100%" alt="Tasks–To Do Sync install flow: one command, two sign-ins, and automatic scheduling">
  </a>
</p>

Create and launch your private Google Apps Script project with one command:

> **Personal or work/school Microsoft account?** The one-command path below is for **personal** Microsoft accounts. **Work or school (organizational) accounts** must use the self-managed Azure/Entra route in the [deployment guide](docs/deployment.md): you register your own Client ID, Client Secret, and redirect URI, and the setup takes longer than the five-minute personal path.

```bash
npx tasks-todo-sync init
```

| Step | What you do | What happens |
|---|---|---|
| **1 · Deploy** | Run `npx tasks-todo-sync init` | Creates your private Apps Script project, pushes the release, and opens the setup wizard |
| **2 · Google sign-in** | Click through the consent screen | Validates safe defaults and script timezone ("Unverified app" → Advanced → Allow) |
| **3 · Microsoft sign-in** | Enter short code at `microsoft.com/link` | Connects personal Microsoft To Do via Device Code Flow — no Azure setup or secrets |
| **4 · Finalize** | Click "Activate" in the wizard | Schedules the 10-minute trigger, runs a health check, and starts synchronization |

**Good to know before you connect:**

- **Microsoft account types.** The guided flow uses Device Code Flow with a **personal** Microsoft account. Work or school (organizational) accounts are not supported by it — those deployments take the self-managed Azure/Entra route in the [deployment guide](docs/deployment.md), which is a longer setup than the five-minute personal path.
- **Why Google asks for Calendar access.** Google's consent screen lists the Calendar scope even when calendar projection is switched off. An Apps Script project's `appsscript.json` manifest is static and cannot request scopes conditionally, so the scope is declared once for every install. The engine only reads and writes the single dedicated `Tasks-ToDo-Sync` calendar it creates itself; your other calendars are never touched.
- **`"This app is blocked"` on personal Gmail accounts.** Google increasingly blocks sensitive OAuth scopes on Apps Script's default unmanaged Cloud project. If the consent screen says `"This app is blocked"`, bind your Apps Script project to your own free standard Google Cloud project in **Testing** mode (no credit card required) — see the [5-step Standard GCP Project guide](docs/deployment.md#troubleshooting-this-app-is-blocked-on-personal-google-accounts).
- **What the engine touches.** Google: Tasks, a dedicated secondary calendar (`Tasks-ToDo-Sync`) that the engine creates itself, and email for alerts. Microsoft: To Do tasks, plus `MailboxSettings.Read` for the account's time zone. The full scope list with the purpose of each entry is in the [deployment guide](docs/deployment.md#oauth-scopes).
- **Operating envelope.** Around **300 synced task pairs** is the conservative recommendation; **600 pairs** is an observed stress boundary, not a support promise. Rounds run every 10 minutes and each must finish inside the Apps Script execution budget.
- **Calendar projection is on by default.** Timed tasks appear as silent 30-minute events on the dedicated calendar; the popup reminder stays off unless you turn it on (`SYNC_CALENDAR_PROJECTION_REMINDER`).
- **Desktop companion credentials.** The Windows companion reuses the OAuth credentials that `clasp login` already stores on your machine (`~/.clasprc.json`) to reach your private deployment — it never handles your Microsoft secrets, and deleting that file only costs you the transport until the next `clasp login`.
- **`detect` briefly reads your project list.** The CLI's `detect` command downloads every Apps Script project visible to your account into a temporary local folder to fingerprint them, then deletes the copies. Nothing leaves your machine, but unrelated private scripts are read in the process.

> **Alternative deployment and authorization options:**
>
> - **Standalone Windows runtime:** For environments without preconfigured Node.js, the [Windows installer (.exe)](https://github.com/simonchai-tw/tasks-todo-sync/releases/latest/download/Tasks-ToDo-Sync-Setup.exe) bundles its own runtime. On startup it only *checks* GitHub Releases for a newer stable version and asks before downloading anything — nothing installs on its own. Turn the startup check off under **Settings → "Check for app updates automatically when the app starts"**, or press **Check for updates now** whenever you like. The [macOS & Linux bootstrap script](https://raw.githubusercontent.com/simonchai-tw/tasks-todo-sync/main/bootstrap.sh) (`curl -fsSL https://raw.githubusercontent.com/simonchai-tw/tasks-todo-sync/main/bootstrap.sh | sh`) provisions Node.js on demand.
> - **Verifying your download:** release notes list the installer's SHA-256 checksum so you can confirm the file matches what was published. The build is not code-signed, so Windows SmartScreen may show a warning on first run — expected for an unsigned open-source installer.
> - **Self-managed Azure / Entra OAuth:** For environments requiring dedicated Azure tenant control (custom Client ID, Client Secret, and redirect URI) instead of Device Code Flow, manual `clasp` deployment remains fully supported. See the [deployment guide](docs/deployment.md).

Follow the **[quick start](docs/quick-start.md)** for the guided walkthrough, or open the **[deployment guide](docs/deployment.md)** for manual setup, upgrades, rollback, and cross-list moves.

## Documentation

| Guide | Use it for |
|---|---|
| [Quick start](docs/quick-start.md) | The shortest personal setup path |
| [Deployment guide](docs/deployment.md) | Personal and Advanced Microsoft authorization, Apps Script, upgrades, and rollback |
| [Engineering audit](docs/audit.md) | Verified behavior, limitations, and deferred work |
| [Google Gemini personalization](docs/gemini-saved-info.md) | Voice and assistant capture for due times and reminders |
| [Security policy](SECURITY.md) | Reporting a vulnerability privately |
| [Changelog](CHANGELOG.md) | Release history |

Questions, ideas, or something not working? [Open an issue](https://github.com/simonchai-tw/tasks-todo-sync/issues/new/choose).

## What's ahead

- **v2.x (current maintenance line):** stays on security and stability patches so existing Google Tasks ↔ Microsoft To Do sync keeps running uninterrupted until Microsoft To Do retires on June 30, 2027.
- **v3.0.0 (planned 1–2 months before June 30, 2027):** ships after full testing for a zero-data-loss, dual-provider transition before the Microsoft leg is removed after shutdown:
  - **Open-standard CalDAV (`VTODO`) provider.** Built on the v2.0.0 provider layer and running alongside Microsoft To Do during the switchover window so existing users can transition seamlessly — connecting Google Tasks with free cloud CalDAV providers, Apple Reminders, Windows, and Android clients while keeping the entire sync engine inside Google Apps Script.
  - **Zero Google Drive permissions.** Completed-task retention (`PURGE`) keeps Apps Script storage bounded natively; the project permanently requires no Google Drive OAuth scope.
  - **One-click free CalDAV bridge.** A stateless, zero-storage edge relay deployable in one click on free platforms such as Cloudflare Workers (no credit card required), enabling Google Apps Script to speak standard CalDAV (`PROPFIND`/`REPORT`) with built-in connection diagnostics.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
