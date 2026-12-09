const GTASKS_BASE = 'https://tasks.googleapis.com/tasks/v1';
const MS_TODO_BASE = 'https://graph.microsoft.com/v1.0/me/todo/lists';
// The zone a Microsoft value was authored in.  Reading it lets the engine ask
// Graph to render date-only dues as local midnight (WO-5 request half).
const MS_MAILBOX_TIME_ZONE_URL_ = 'https://graph.microsoft.com/v1.0/me/mailboxSettings/timeZone';
const MS_AUTH_MODE_PROPERTY_ = 'MS_AUTH_MODE';
const MS_AUTH_MODE_PERSONAL_ = 'personal_device';
const MS_AUTH_MODE_ADVANCED_ = 'advanced_entra';
// Public application identifiers are not credentials. This app registration
// is a personal-account-only public client and has no secret or redirect URI.
const MS_PERSONAL_CLIENT_ID_ = '1139ef4a-297c-4c4f-b414-6393aec2ee31';
const MS_PERSONAL_AUTHORITY_ = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const MS_PERSONAL_SCOPE_ = 'Tasks.ReadWrite MailboxSettings.Read offline_access';
const MS_PERSONAL_DEVICE_SESSION_KEY_ = 'MS_PERSONAL_DEVICE_SESSION_V1';
const MS_PERSONAL_ACCESS_TOKEN_KEY_ = 'MS_PERSONAL_ACCESS_TOKEN';
const MS_PERSONAL_REFRESH_TOKEN_KEY_ = 'MS_PERSONAL_REFRESH_TOKEN';
const MS_PERSONAL_ACCESS_EXPIRES_AT_KEY_ = 'MS_PERSONAL_ACCESS_EXPIRES_AT';
const MS_PERSONAL_GRANTED_SCOPE_KEY_ = 'MS_PERSONAL_GRANTED_SCOPE';
const MS_PERSONAL_VERIFIED_KEY_ = 'MS_PERSONAL_VERIFIED';
// An Advanced-to-Personal change is a small transaction.  This evidence is
// deliberately user-scoped, short-lived, and consumed only after the new
// Personal token set has passed a live Graph probe.
const MS_PERSONAL_MODE_SWITCH_APPROVAL_KEY_ = 'MS_PERSONAL_MODE_SWITCH_PENDING_V1';
const MS_PERSONAL_MODE_SWITCH_APPROVAL_TTL_MS_ = 30 * 60 * 1000;
const MS_PERSONAL_REFRESH_MARGIN_MS_ = 5 * 60 * 1000;
const STATE_KEY = 'sync_state_main';
const ROUND_FENCE_KEY = STATE_KEY + '_round_fence';
// This small manifest points at complete main-state generations only.  It is
// deliberately separate from the ordinary previousGeneration checkpoint,
// which can be an in-progress sync save.
const SUCCESSFUL_ROUND_MANIFEST_KEY = STATE_KEY + '_successful_round_manifest';
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MOVE_CREATE_RECOVERY_WINDOW_MS = 10 * 60 * 1000;
const TASK_CREATE_BATCH_SIZE = 25;
const TASK_CREATE_BATCH_START_RESERVE_MS = 45 * 1000;
const TASK_CREATE_PROGRESS_KEY = 'SYNC_TASK_CREATE_PROGRESS_V1';
const TASK_CREATE_OPERATION_PROPERTY = 'SYNC_TASK_CREATE_OPERATION_JSON';
const TASK_CREATE_RELEASE_CONFIRMATION = 'I_UNDERSTAND_DUPLICATE_RISK_RELEASE_FOR_REPOST';
let SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_ = false;
let SYNC_TASK_CREATE_BATCH_PENDING_STATE_ = null;
const RUN_LIMIT_MS = 5.25 * 60 * 1000;
const DESTRUCTIVE_OPERATION_RESERVE_MS = 45 * 1000;
// Bounded per-round remote task deletion.
//
// The two-phase intent contract (durable journal commit -> remote DELETE ->
// completion commit) already exists since v0.5.0: saveDeletionJournalDurably_
// persists every prepared journal in ONE save before any remote call.  What was
// missing is a ceiling on how many confirmed candidates a single round may
// delete.  Without it one round can issue an unbounded number of remote deletes
// after a single checkpoint, so a large backlog puts every delete beyond the
// checkpoint at risk if the run dies mid-batch.
//
// K=15 keeps each round's destructive exposure small and predictable.  The cap
// is applied to the REMOTE delete set only: candidates that lose the cut stay in
// pendingTaskDeletions with their confirmations intact and are retried next
// round, so nothing is lost, only deferred.
const TASK_DELETE_MAX_PER_ROUND = 15;
// Apps Script permits a six-minute execution.  Ten minutes is the first
// supported minute cadence which remains above that hard ceiling, so a slow
// run can finish or release its lock before the next scheduled opportunity.
const SYNC_TRIGGER_INTERVAL_MINUTES = 10;
const MOVE_EXTENSION_NAME = 'com.tasksTodoSync.move';
// Graph has returned two service-normalized open-extension identities for To Do.
// Keep an exact allowlist: never accept a bare name, suffix match, or other prefix.
const MOVE_EXTENSION_IDS = [
  'microsoft.graph.openTypeExtension.' + MOVE_EXTENSION_NAME,
  'Microsoft.OutlookServices.OpenTypeExtension.' + MOVE_EXTENSION_NAME
];
const TASK_CREATE_EXTENSION_NAME = 'com.tasksTodoSync.create';
const TASK_CREATE_EXTENSION_IDS = [
  'microsoft.graph.openTypeExtension.' + TASK_CREATE_EXTENSION_NAME,
  'Microsoft.OutlookServices.OpenTypeExtension.' + TASK_CREATE_EXTENSION_NAME
];
const TASK_MOVE_OPERATION_PROPERTY = 'SYNC_TASK_MOVE_OPERATION_JSON';
const TASK_MOVE_OPERATION_RECEIPT_KEY = 'sync_task_move_operation_before_image';
const SUBTASK_OPERATION_PROPERTY = 'SYNC_SUBTASK_OPERATION_JSON';
const HTTP_MAX_RETRIES = 4;
// Execution-local only. The durable fence lives in User Properties; this flag
// makes every sync-path checkpoint write a stripped safety projection until a
// final state commit has succeeded.
let SYNC_ROUND_FENCE_ACTIVE_ = false;
let SYNC_ROUND_FENCE_ROUND_ID_ = null;
let SYNC_ROUND_PROOF_BASELINE_ = null;
const CHUNK_SIZE = 7000;
const PROPERTY_VALUE_SAFE_LIMIT_BYTES = 8 * 1024;
const PROPERTY_STORE_SAFE_LIMIT_BYTES = 450 * 1024;
// Warn before the fail-closed 450 KiB preflight ceiling.  This intentionally
// leaves roughly 20% of the safe store for OAuth2 and other private properties.
const PROPERTY_STORE_WARNING_BYTES = 360 * 1024;
const STORAGE_PRESSURE_ALERT_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
// Completed-task retention (PURGE only).
//
// A completed pair is eligible for eviction from Hot State once BOTH sides are
// completed and the LATER of the two provider completion timestamps is older
// than the deadline.  The timestamps are read from the provider inventory every
// round (Google `task.completed`, Microsoft `task.completedDateTime`), so no
// completion clock is persisted and no schema field is added.
//
// COLD_STORE (Drive L3) is deliberately NOT implemented in 2.0: it needs a new
// Drive OAuth scope, which would force every existing deployment to re-authorize.
// The mode constant exists so a future 2.1 can add the second mode without
// changing this contract; until then only 'PURGE' is accepted and anything else
// fails closed to no eviction.
const DEFAULT_COMPLETED_RETENTION_DAYS = 90;
// The floor exists so a misconfigured property can never turn retention into an
// accidental mass eviction of recent history.
const MIN_COMPLETED_RETENTION_DAYS = 14;
const DEFAULT_COMPLETED_RETENTION_MODE = 'PURGE';
const COMPLETED_RETENTION_MODE_PURGE = 'PURGE';
// Upper bound for the setup wizard's retention input.  The engine itself has no
// ceiling (retention.gs clamps only the floor), but an unbounded wizard field
// invites a typo that turns retention into a permanent no-op.
const WIZARD_RETENTION_DAYS_MAX_ = 3650;
// Soft watermark: when encoded Hot State crosses this, retention runs early on
// the oldest eligible completed pairs instead of waiting for the deadline.  It
// is intentionally well below PROPERTY_STORE_WARNING_BYTES (360 KiB) so the
// pressure path acts before the email alert and far before the 450 KiB
// fail-closed preflight ceiling.
const STATE_HOT_SOFT_LIMIT_BYTES = 75 * 1024;
// Bounded per-round eviction so a large backlog cannot consume the whole run
// budget; the remainder continues on the next round.
const RETENTION_PURGE_MAX_PER_ROUND = 25;
// Dual-cadence.  A fast incremental tick replaces the full task
// inventory read on rounds 1..N-1; every N-th round stays a full reconciliation
// tick so hard deletions (which no delta channel can prove) still converge
// through the unchanged two-round confirmation contract.  N = 6 with a 10-minute
// trigger yields 5 fast ticks and 1 full tick per hour.
const FULL_RECONCILIATION_EVERY_N_ROUNDS = 6;
// Google `updatedMin` is an inclusive lower bound on the task's last
// modification time.  Re-reading a 60-second overlap guarantees a task whose
// `updated` timestamp was still settling during the previous tick is seen again
// instead of being skipped forever.
const INCREMENTAL_UPDATED_MIN_OVERLAP_MS = 60 * 1000;
const MAX_STATE_GENERATION_CHUNKS = 100;
const MAX_STATE_UNCOMPRESSED_BYTES = 2 * 1024 * 1024;
// State generations written by this version are gzip-compressed before being
// Base64-encoded for PropertiesService.  The codec information lives in the
// manifest, not in an implicit key name, so older URI-encoded generations
// remain readable and a damaged or unknown generation can fail closed.
const STATE_CODEC_GZIP_BASE64 = 'gzip-base64';
const STATE_CODEC_VERSION = 1;
const STATE_INTEGRITY_ALGORITHM = 'SHA-256';
const STATE_INTEGRITY_ENCODING = 'base64';
const PAGINATION_MAX_PAGES = 100;
const PAGINATION_RESERVE_MS = 20000;
const CONTAINED_MUTATION_FAILURE_ID_LIMIT = 20;
const ALLOW_NAME_PAIRING = false;
const REQUIRE_LIST_ALLOWLIST = true;
const DEFAULT_ALLOW_DELETIONS = false;
// List deletion is deliberately a separate, opt-in capability.  It is only
// effective in auto discovery mode; explicit ID pairings are an operator
// controlled mode and must never turn a property typo into a remote delete.
const DEFAULT_ALLOW_LIST_DELETIONS = false;
const DEFAULT_ALLOW_TASK_MOVES = false;
const DEFAULT_LIST_DISCOVERY_MODE = 'explicit';
const DEFAULT_SYNC_TIME_ZONE = 'Asia/Taipei';
// These public-deployment defaults are intentionally explicit and limited to
// four non-secret settings. Keep them separate from runtime fallbacks: a
// missing or invalid setting must remain conservative until setup validates it.
const PUBLIC_SETUP_DEFAULTS = {
  SYNC_LIST_DISCOVERY_MODE: 'auto',
  SYNC_ALLOW_DELETIONS: 'true',
  SYNC_ALLOW_LIST_DELETIONS: 'true',
  SYNC_ALLOW_TASK_MOVES: 'true'
};
const MICROSOFT_WINDOWS_TIME_ZONES = {
  'utc': 'UTC',
  'coordinated universal time': 'UTC',
  'taipei standard time': 'Asia/Taipei',
  'china standard time': 'Asia/Shanghai',
  'tokyo standard time': 'Asia/Tokyo',
  'korea standard time': 'Asia/Seoul',
  'india standard time': 'Asia/Kolkata',
  'se asia standard time': 'Asia/Bangkok',
  'singapore standard time': 'Asia/Singapore',
  'pacific standard time': 'America/Los_Angeles',
  'mountain standard time': 'America/Denver',
  'central standard time': 'America/Chicago',
  'eastern standard time': 'America/New_York',
  'atlantic standard time': 'America/Halifax',
  'newfoundland standard time': 'America/St_Johns',
  'gmt standard time': 'Europe/London',
  'w. europe standard time': 'Europe/Berlin',
  'central europe standard time': 'Europe/Budapest',
  'romance standard time': 'Europe/Paris',
  'e. europe standard time': 'Europe/Chisinau',
  'fle standard time': 'Europe/Kyiv',
  'israel standard time': 'Asia/Jerusalem',
  'south africa standard time': 'Africa/Johannesburg',
  'arabian standard time': 'Asia/Dubai',
  'w. australia standard time': 'Australia/Perth',
  'aus eastern standard time': 'Australia/Sydney',
  'e. australia standard time': 'Australia/Brisbane',
  'new zealand standard time': 'Pacific/Auckland'
};
const VERBOSE_LOG = false;
const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const ALERT_KEYS = {
  reauth: 'alert_reauth_last_at',
  fatal: 'alert_fatal_last_at',
  storagePressure: 'alert_storage_pressure_last_at',
  listFault: 'alert_listfault_last_at',
  bothRecurrence: 'alert_both_recurrence_last_at',
  timeBridgeQuarantine: 'alert_tb_quarantine_last_at',
  syncStale: 'alert_sync_stale_last_at'
};
let RUN_STARTED_AT = 0;
let SYNC_OBSERVABILITY_ = null;
const MOVE_FINGERPRINT_PREFIX = 'sha256b64:';

// Time Bridge constants (v0.8.0: canonical time record + idempotent renderers)
const TIME_BRIDGE_OPS_MAX_PER_ROUND = 20;
// R-4 failure ladder: full speed for the first failures, then one attempt per
// day; after the slow lane also fails repeatedly the pair is quarantined and the
// operator is notified once per alert cooldown.
const TIME_BRIDGE_RETRY_FULL_SPEED_MAX = 6;
const TIME_BRIDGE_RETRY_SLOW_LANE_MAX = 3;
const TIME_BRIDGE_RETRY_SLOW_LANE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TIME_BRIDGE_MARKER_REGEX_ = /^[ \t\u3000]*[[［][ \t\u3000]*TTS-TIME[ \t\u3000]*[:：][ \t\u3000]*(?:([01]\d|2[0-3])[:：]([0-5]\d)|(NONE))[ \t\u3000]*[\]］][ \t\u3000]*\r?$/i;
const TIME_BRIDGE_WHOLE_NOTES_CHECK_REGEX_ = /^[ \t\u3000]*[[［].*TTS-TIME.*[\]］].*\r?$/i;
const TIME_BRIDGE_EVENT_DURATION_MINUTES = 30;
const TIME_BRIDGE_CALENDAR_SUMMARY = 'Tasks-ToDo-Sync';
// Product decision (Simon, 2026-09-30): calendar projection ships ON by default;
// the reminder duplication knob is what stays OFF by default.
const DEFAULT_SYNC_CALENDAR_PROJECTION = true;
const DEFAULT_SYNC_CALENDAR_PROJECTION_REMINDER = false;
// The notes-tail time micro-badge rewrites user notes, so it is
// opt-in and OFF by default.  Turning it on renders/updates 🕒 HH:mm at the end
// of the user notes (before the managed resource block) for Time Bridge pairs.
const DEFAULT_SYNC_TIME_BADGE = false;
// Category / importance mapping is opt-in and OFF by default.
// The confirmation record lives in a Script Property so it survives rounds and
// can be reset; the round context below is execution-local only.  opt-in is
// deliberately off until previewCategoryImportance() +
// applyCategoryImportanceConfirmation() have been run, so an upgrade can never
// clear a user's existing Microsoft importance/categories on the first round.
const CATEGORY_IMPORTANCE_CONFIRMATION = 'I_CONFIRM_CATEGORY_IMPORTANCE_MS_WRITES';
const CATEGORY_IMPORTANCE_CONFIRMED_PROPERTY = 'SYNC_CATEGORY_IMPORTANCE_CONFIRMED_JSON';
// Execution-local. syncAll() sets it after state + safety are loaded and clears
// it in a finally block.  Every MS payload builder reads this gate; when it is
// null (or enabled/confirmed false) they emit byte-for-byte legacy payloads.
var CATEGORY_IMPORTANCE_ROUND_ = null;
