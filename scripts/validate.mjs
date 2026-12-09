import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { GAS_SOURCE_FILES } from '../lib/gas-files.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const gasSources = GAS_SOURCE_FILES.map((filename) => ({
  filename,
  source: readFileSync(new URL(`../${filename}`, import.meta.url), 'utf8')
}));
const code = gasSources.map(({ source }) => source).join('\n');
const setup = readFileSync(new URL('../Setup.html', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../appsscript.json', import.meta.url), 'utf8'));
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const packageLock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const rootClaspignore = readFileSync(new URL('../.claspignore', import.meta.url), 'utf8');
const packagedClaspignore = readFileSync(new URL('../assets/claspignore', import.meta.url), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(packageJson.name === 'tasks-todo-sync', 'package name must remain tasks-todo-sync');
assert(typeof packageJson.version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(packageJson.version),
  'package version must be a valid release version');
assert(packageJson.private === false, 'package must remain publishable');
assert(packageJson.author === 'tasks-todo-sync', 'package author must remain tasks-todo-sync');
assert(Array.isArray(packageJson.contributors) && packageJson.contributors.length === 2
  && packageJson.contributors[0] === 'ChatGPT' && packageJson.contributors[1] === 'Claude',
  'package contributors must be ["ChatGPT", "Claude"]');
assert(packageLock.name === packageJson.name && packageLock.version === packageJson.version,
  'package-lock metadata must match package.json');
const lockRoot = packageLock.packages?.[''];
assert(lockRoot && lockRoot.name === packageJson.name && lockRoot.version === packageJson.version,
  'package-lock root metadata must match package.json');
assert(JSON.stringify(lockRoot.dependencies || {}) === JSON.stringify(packageJson.dependencies || {}),
  'package-lock root dependencies must match package.json');

const cliPath = fileURLToPath(new URL('../bin/tasks-todo-sync.mjs', import.meta.url));
let cliVersion = null;
try {
  cliVersion = execFileSync(process.execPath, [cliPath, '--version'], {
    cwd: root,
    encoding: 'utf8'
  }).trim();
} catch (error) {
  // Windows can refuse to spawn a second copy of a running node.exe with
  // EBUSY (file locked).  That is an environment limitation, not a package
  // defect; everything else in this gate is spawn-free and still runs.
  if (error && error.code === 'EBUSY') {
    console.warn('[validate] CLI --version check skipped: spawning a child node process failed with EBUSY on this machine.');
  } else {
    throw error;
  }
}
assert(cliVersion === null || cliVersion === packageJson.version, 'CLI --version must match package.json');

for (const { filename, source } of gasSources) new vm.Script(source, { filename });

const topLevelDeclarations = new Map();
const topLevelFunctions = [];
for (const { filename, source } of gasSources) {
  for (const match of source.matchAll(/^(?:function\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/gm)) {
    const previous = topLevelDeclarations.get(match[1]);
    assert(!previous, `Duplicate top-level declaration ${match[1]} in ${previous} and ${filename}`);
    topLevelDeclarations.set(match[1], filename);
    if (match[0].startsWith('function ')) topLevelFunctions.push([match[1], filename]);
  }
}
const publicEntrypoints = topLevelFunctions.filter(([name]) => !name.endsWith('_'));
// 60 since v1.2.0 (2026-11-08): previewCategoryImportance and
// applyCategoryImportanceConfirmation joined the public surface as the two-stage
// dry-run / confirmation entrypoints for the category-importance opt-in.  All
// of their helpers end with _ so the rest of the count is unchanged.
// 58 since 2026-10-12: previewTaskCreateBatchRelease and
// applyTaskCreateBatchRelease joined doGet/doPost as public web app
// entrypoints — the operator release exit for finalize-wedged task-create
// batches.  56 was the count from 2026-10-07, when doPost joined doGet
// after the companion's JSON API replaced the scripts.run transport.
assert(publicEntrypoints.length === 60, `Expected 60 public entrypoints, found ${publicEntrypoints.length}`);
assert(publicEntrypoints.every(([, filename]) => filename === 'Code.gs'),
  'All public and compatibility entrypoints must remain in Code.gs');

function claspGasAllowlist(text) {
  return text.split(/\r?\n/)
    .filter((line) => /^![^/]+\.gs$/.test(line))
    .map((line) => line.slice(1))
    .sort();
}
// 24 since 2026-12-07: provider-adapter.gs (v2.0 provider abstraction layer)
// joined the deployable set (23 since 2026-12-06: retention.gs, v2.0 P4-lite;
//  21 since 2026-11-17: calendar-intake.gs and subtask-move.gs;
//  19 since 2026-10-12: task-create-recovery.gs).
const canonicalGasFiles = [...GAS_SOURCE_FILES].sort();
assert(canonicalGasFiles.length === 24, `Expected 24 canonical .gs files, found ${canonicalGasFiles.length}`);
assert(JSON.stringify(claspGasAllowlist(rootClaspignore)) === JSON.stringify(canonicalGasFiles),
  'Root .claspignore GAS allowlist must match canonical deployable set');
assert(JSON.stringify(claspGasAllowlist(packagedClaspignore)) === JSON.stringify(canonicalGasFiles),
  'Packaged .claspignore GAS allowlist must match canonical deployable set');
assert(!rootClaspignore.split(/\r?\n/).includes('!Setup.html'),
  'Root private .claspignore must not deploy Setup.html');
assert(packagedClaspignore.split(/\r?\n/).includes('!Setup.html'),
  'Packaged public .claspignore must deploy Setup.html');

const requiredFunctions = [
  'initializeSafeDefaults',
  'setupStatus',
  'doGet',
  'setupWizardBeginPersonalAuthorization',
  'setupWizardPollPersonalAuthorization',
  'setupWizardPersonalAuthorizationStatus',
  'setupWizardPrepareGoogle',
  'setupWizardOverview',
  'setupWizardSavePreferences',
  'setupWizardFinalize',
  'setupWizardRunFirstSync',
  'showRedirectUri',
  'startAuthorization',
  'authCallback',
  'listGoogleTaskLists',
  'listMicrosoftTaskLists',
  'createGList_',
  'deleteGList_',
  'deleteMsList_',
  'planAutoListMappings_',
  'classifyListLifecycle_',
  'applyConfirmedListDeletions_',
  'ensureAutoListMappings_',
  'validateConfiguredListPairs',
  'applyConfiguredListPairs',
  'adoptExistingListMappingsAsConfiguredPairs',
  'dryRunReport',
  'syncAll',
  'createTrigger',
  'deleteSyncTriggers',
  'inspectSubtaskOperations',
  'previewSubtaskOperation',
  'applySubtaskOperation',
  'inspectTaskMoveJournals',
  'previewTaskMoveJournalOperation',
  'applyTaskMoveJournalOperation',
  'inspectTaskCreateBatch',
  'previewTaskCreateBatchOperation',
  'applyTaskCreateBatchOperation',
  'previewTaskCreateBatchRelease',
  'applyTaskCreateBatchRelease',
  'healthCheck'
];

for (const name of requiredFunctions) {
  if (!new RegExp(`function\\s+${name}\\s*\\(`).test(code)) {
    throw new Error(`Missing required function: ${name}`);
  }
}

const declarations = new Map([...code.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*([^;]+);/g)]
  .map((match) => [match[1], match[2].replace(/\s+/g, ' ').trim()]));
for (const [name, expected] of [
  ['SYNC_TRIGGER_INTERVAL_MINUTES', '10'],
  ['DESTRUCTIVE_OPERATION_RESERVE_MS', '45 * 1000'],
  ['ALLOW_NAME_PAIRING', 'false'],
  ['REQUIRE_LIST_ALLOWLIST', 'true'],
  ['DEFAULT_ALLOW_DELETIONS', 'false'],
  ['DEFAULT_ALLOW_LIST_DELETIONS', 'false'],
  ['DEFAULT_ALLOW_TASK_MOVES', 'false'],
  ['DEFAULT_LIST_DISCOVERY_MODE', "'explicit'"]
]) {
  assert(declarations.get(name) === expected, `${name} must remain ${expected}`);
}

// WO-14: PUBLIC_SETUP_DEFAULTS is what the setup wizard actually writes for
// new installs; a silent drift there changes user-visible behavior with no
// test to catch it.  The four install-time defaults are pinned here.
const publicSetupDefaultsMatch = code.match(/const\s+PUBLIC_SETUP_DEFAULTS\s*=\s*\{[\s\S]*?\n\};/);
assert(publicSetupDefaultsMatch, 'PUBLIC_SETUP_DEFAULTS must remain defined in globals.gs');
for (const [name, expected] of [
  ['SYNC_LIST_DISCOVERY_MODE', "'auto'"],
  ['SYNC_ALLOW_DELETIONS', "'true'"],
  ['SYNC_ALLOW_LIST_DELETIONS', "'true'"],
  ['SYNC_ALLOW_TASK_MOVES', "'true'"]
]) {
  assert(new RegExp(`${name}\\s*:\\s*${expected}(?:,\\s*)?$`, 'm').test(publicSetupDefaultsMatch[0]),
    `PUBLIC_SETUP_DEFAULTS.${name} must remain ${expected}`);
}
assert(/const\s+MOVE_EXTENSION_NAME\s*=\s*['"]com\.tasksTodoSync\.move['"]/.test(code),
  'move extension name must remain stable');
assert(/const\s+MOVE_EXTENSION_IDS\s*=\s*\[[\s\S]*?MOVE_EXTENSION_NAME/.test(code)
  && /MOVE_EXTENSION_IDS\.indexOf\(extension\.id\)\s*>=\s*0/.test(code),
  'move recovery must use the service-normalized extension-id allowlist');
assert(/\.everyMinutes\(SYNC_TRIGGER_INTERVAL_MINUTES\)/.test(code),
  'trigger cadence must use the configured interval constant');
assert(/function\s+taskMoveOperationIntent_\s*\(/.test(code)
  && /taskMoveOperationEvidenceDigest_\s*\(/.test(code),
  'move operation intent and evidence helpers must remain present');

for (const marker of [
  "const TASK_MOVE_OPERATION_PROPERTY = 'SYNC_TASK_MOVE_OPERATION_JSON';",
  "const TASK_MOVE_OPERATION_RECEIPT_KEY = 'sync_task_move_operation_before_image';",
  'TIME_BUDGET_TASK_DELETE_RECOVERY_READ',
  'TIME_BUDGET_LIST_DELETE_RECOVERY_READ',
  'TIME_BUDGET_MOVE_DELETE_REMOTE'
]) {
  assert(code.includes(marker), `Missing sync invariant: ${marker}`);
}

if (/\$expand=extensions\(\$filter=id[^\n]*(?:microsoft\.graph|Microsoft\.OutlookServices)/.test(code)) {
  throw new Error('Move extension query must filter by the unqualified extension name, not a service prefix');
}
if (/extension\.id\s*===\s*MOVE_EXTENSION_NAME|\.endsWith\([^\n]*MOVE_EXTENSION_NAME/.test(code)) {
  throw new Error('Move recovery must use the exact service-normalized extension-id allowlist');
}

if (/\.everyMinutes\(15\)/.test(code) || /15-minute sync trigger/i.test(code)) {
  throw new Error('Current trigger implementation must not claim or install a 15-minute cadence');
}

for (const relative of [
  '../README.md', '../docs/deployment.md', '../docs/quick-start.md',
  '../docs/e2e-validation.md', '../SECURITY.md'
]) {
  const text = readFileSync(new URL(relative, import.meta.url), 'utf8');
  if (/runs every 15 minutes|creates? (?:the |a )?15-minute .*trigger/i.test(text)) {
    throw new Error(`${relative} still presents 15 minutes as the current cadence`);
  }
}

if (!code.includes("getProperty('SYNC_LIST_PAIRS_JSON')")) {
  throw new Error('Explicit list pairing must be configured through SYNC_LIST_PAIRS_JSON');
}

for (const property of [
  'SYNC_LIST_DISCOVERY_MODE',
  'SYNC_EXCLUDED_LIST_NAMES',
  'SYNC_ALLOW_DELETIONS',
  'SYNC_ALLOW_LIST_DELETIONS',
  'SYNC_ALLOW_TASK_MOVES'
]) {
  if (!code.includes(`getProperty('${property}')`)) {
    throw new Error(`Missing auto-discovery safety property: ${property}`);
  }
}

const scopes = new Set(manifest.oauthScopes || []);
for (const scope of [
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/script.external_request',
  'https://www.googleapis.com/auth/script.send_mail',
  'https://www.googleapis.com/auth/script.scriptapp',
  'https://www.googleapis.com/auth/userinfo.email'
]) {
  if (!scopes.has(scope)) throw new Error(`Missing OAuth scope: ${scope}`);
}

const oauth2 = manifest.dependencies?.libraries?.find((item) => item.userSymbol === 'OAuth2');
if (!oauth2 || oauth2.version !== '43' || oauth2.developmentMode !== false) {
  throw new Error('OAuth2 library must be pinned to version 43 with developmentMode=false');
}

assert(manifest.webapp?.access === 'MYSELF', 'setup web app access must remain MYSELF');
assert(manifest.webapp?.executeAs === 'USER_DEPLOYING',
  'setup web app must execute as USER_DEPLOYING');
assert(code.includes("const MS_PERSONAL_CLIENT_ID_ = '1139ef4a-297c-4c4f-b414-6393aec2ee31';"),
  'Personal Device Flow public client ID must remain explicit');
assert(!/\.innerHTML\s*=/.test(setup), 'Setup wizard must not render dynamic data with innerHTML');
for (const forbidden of ['device_code', 'access_token', 'refresh_token', 'MS_CLIENT_SECRET']) {
  if (setup.includes(forbidden)) throw new Error(`Setup wizard exposes forbidden field: ${forbidden}`);
}
assert(setup.includes('microsoft.com/link') && setup.includes('microsoft.com/devicelogin'),
  'Setup wizard must identify current and legacy official Microsoft device sign-in pages');

for (const forbidden of ['MS_CLIENT_SECRET=', 'CLASPRC_JSON=', 'Bearer eyJ']) {
  if (code.includes(forbidden)) throw new Error(`Possible committed secret: ${forbidden}`);
}

// Date-bomb scan (added v0.8.3, WO-2 relapse 2026-10-01): a calendar date
// literal in a test fixture that equals today or tomorrow breaks the moment
// the real calendar advances.  Either build the fixture from Date.now() or
// mark the test with FIXED-DATE-OK when a pinned date is intentional.
//
// Three refinements, each answering a false positive that actually occurred:
//
// 1. Comment lines are ignored. A date written in a comment records when a bug
//    was observed ("measured on 2026-10-06"). That is history; it cannot break
//    when the calendar advances, and flagging it trains people to ignore the
//    check.
// 2. FIXED-DATE-OK is honoured for the whole test, not just the line it sits
//    on. The original per-line rule meant a marker on the line above a literal
//    did nothing, which is the easiest way to mark a fixture and still fail.
// 3. A pinned date is often not "today" at all. Tests that move a due date from
//    A to B need both values fixed so the pair still lines up; deriving one of
//    them from Date.now() would break the pairing on the day the calendar moves.
//    That is the case the marker exists for, so honouring it per test is the
//    intended behaviour, not a loophole.
{
  const { readdirSync, readFileSync: rf } = await import('node:fs');
  const dayMs = 24 * 60 * 60 * 1000;
  const startOfUtcDay = (ms) => Math.floor(ms / dayMs) * dayMs;
  const today = startOfUtcDay(Date.now());
  const bombs = [];
  // A test body runs from its test(...) / it(...) / describe(...) opener to the
  // next opener, or end of file. Tracking opens rather than braces is enough
  // here: the rule only needs to know which dates belong to the same test, and
  // nesting describe blocks still reads as one region, which is the safe
  // direction to err (fewer false positives, and a genuinely pinned date
  // declared anywhere in the region applies to it).
  const opener = /^\s*(?:test|it|describe)\s*\(/;
  const isComment = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line);
  for (const file of readdirSync('tests').filter((f) => f.endsWith('.test.mjs'))) {
    const lines = rf(`tests/${file}`, 'utf8').split(/\r?\n/);
    const markedFrom = [];
    let regionStart = 0;
    let regionMarked = false;
    for (let i = 0; i < lines.length; i++) {
      if (opener.test(lines[i])) {
        // Close the previous region, carrying its verdict forward.
        for (let j = regionStart; j < i; j++) markedFrom.push(regionMarked);
        regionStart = i;
        regionMarked = false;
      }
      if (lines[i].includes('FIXED-DATE-OK')) regionMarked = true;
    }
    for (let j = regionStart; j < lines.length; j++) markedFrom.push(regionMarked);

    lines.forEach((line, i) => {
      if (markedFrom[i]) return;
      if (isComment(line)) return;
      for (const m of line.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
        const when = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const deltaDays = Math.round((when - today) / dayMs);
        if (deltaDays >= -1 && deltaDays <= 1) {
          bombs.push(`tests/${file}:${i + 1} ${m[0]} (|=|today+${deltaDays}; make it dynamic or mark the test FIXED-DATE-OK)`);
        }
      }
    });
  }
  if (bombs.length) {
    throw new Error(`Date-bomb fixtures detected (break when the calendar advances):\n${bombs.join('\n')}`);
  }
}

console.log('Static validation passed.');
