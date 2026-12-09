/* ---------------------------------------------------------------------------
 * Completed-task retention (PURGE mode only).
 *
 * Purpose: bound Hot State growth by evicting mapping records for pairs that
 * both providers report as completed long enough ago.  This is a STATE
 * operation only: it never deletes a remote task and never calls Drive.
 *
 * Why no persisted completion clock: Google returns `task.completed` (RFC3339)
 * and Microsoft returns `task.completedDateTime` on every inventory read
 * (`getGTasks_` already requests showCompleted=true).  The deadline is computed
 * from those provider values each round, so no schema field is added and no
 * migration is required.
 *
 * Anti-resurrection (T1 gate): eviction alone would make the still-present
 * remote completed task look unmapped on the next round, and
 * `taskCreateBatchCandidates_` would recreate it on the other side.  Every
 * evicted pair therefore leaves a bounded `retiredPairs` evidence record
 * carrying BOTH ids and the field fingerprint, and the create-candidate filter
 * consults it (id match OR fingerprint match) so an untouched retired task is
 * never re-imported as a brand-new active task.
 * ------------------------------------------------------------------------- */

/* Read the provider-reported completion timestamp for one task, as epoch ms.
 * Returns null when the provider did not supply a parseable value, which makes
 * the pair ineligible (fail-closed: never evict on an unknown clock). */
function completedAtMsFromGoogleTask_(task) {
  if (!task || typeof task !== 'object') return null;
  if (String(task.status || '') !== 'completed') return null;
  return parseProviderTimestampMs_(task.completed);
}

function completedAtMsFromMicrosoftTask_(task) {
  if (!task || typeof task !== 'object') return null;
  if (String(task.status || '') !== 'completed') return null;
  return parseMicrosoftCompletionMs_(task.completedDateTime);
}

/* Microsoft returns `completedDateTime` as a dateTimeTimeZone OBJECT
 * (`{dateTime, timeZone}`), not an ISO string.  Passing that object to
 * `parseProviderTimestampMs_` stringifies it to "[object Object]", which
 * `Date.parse` rejects, so every real Microsoft task resolved to null and
 * `retentionEligiblePair_` could never become eligible — eviction was
 * unreachable on live data while the unit fixtures (which used plain ISO
 * strings) stayed green.
 *
 * The object shape is parsed through the existing time-bridge helper so the
 * Windows time-zone names Graph emits resolve identically to `dueDateTime`.
 * A plain string is still accepted: `timeBridgeParseDateTimeZoneMs_` reads
 * `dtz.dateTime`, so a bare string falls through to the RFC3339 path below. */
function parseMicrosoftCompletionMs_(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'object') {
    let ms = NaN;
    try {
      ms = timeBridgeParseDateTimeZoneMs_(value);
    } catch (e) {
      ms = NaN;
    }
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseProviderTimestampMs_(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

/* Effective retention configuration.  A missing/invalid Script Property falls
 * back to the frozen defaults; an out-of-range value is clamped to the floor
 * rather than trusted, so a typo can never enable mass eviction. */
function completedRetentionDays_() {
  const raw = readScriptPropertyOrDefault_('SYNC_COMPLETED_RETENTION_DAYS', null);
  if (raw === null || raw === '') return DEFAULT_COMPLETED_RETENTION_DAYS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_COMPLETED_RETENTION_DAYS;
  const rounded = Math.floor(parsed);
  if (rounded < MIN_COMPLETED_RETENTION_DAYS) return MIN_COMPLETED_RETENTION_DAYS;
  return rounded;
}

/* Only 'PURGE' is implemented in 2.0.  Any other value — including the
 * not-yet-built 'COLD_STORE' — disables eviction entirely rather than guessing. */
function completedRetentionMode_() {
  const raw = String(readScriptPropertyOrDefault_('SYNC_COMPLETED_RETENTION_MODE', DEFAULT_COMPLETED_RETENTION_MODE) || '')
    .trim().toUpperCase();
  return raw === COMPLETED_RETENTION_MODE_PURGE ? COMPLETED_RETENTION_MODE_PURGE : 'OFF';
}

function readScriptPropertyOrDefault_(key, fallback) {
  try {
    if (typeof PropertiesService === 'undefined' || !PropertiesService) return fallback;
    const value = PropertiesService.getScriptProperties().getProperty(key);
    return value === null || value === undefined ? fallback : value;
  } catch (e) {
    return fallback;
  }
}

/* A pair is eligible only when BOTH sides are completed AND the LATER of the
 * two completion timestamps is past the deadline.  Using the later timestamp is
 * deliberate: a pair completed on one side long ago but only just now on the
 * other must not be evicted. */
function retentionEligiblePair_(rec, gTask, msTask, cutoffMs) {
  if (!rec || !gTask || !msTask) return false;
  const gCompleted = completedAtMsFromGoogleTask_(gTask);
  const msCompleted = completedAtMsFromMicrosoftTask_(msTask);
  if (gCompleted === null || msCompleted === null) return false;
  const laterCompleted = Math.max(gCompleted, msCompleted);
  return laterCompleted <= cutoffMs;
}

/* Evict one eligible pair from Hot State and leave bounded anti-resurrection
 * evidence.  The counterpart remote tasks are NOT deleted; only local mapping
 * state shrinks. */
function purgeCompletedPair_(state, gId, rec, roundId, now) {
  ensureAbsenceTerminalState_(state);
  state.retiredPairs[gId] = {
    gId: gId,
    msId: rec.msId,
    gListId: rec.gListId,
    msListId: rec.msListId,
    retiredAt: new Date(now).toISOString(),
    retiredRoundId: roundId || null,
    reason: 'RETENTION_PURGE',
    ttlExpiresAt: now + RETIRED_PAIR_TTL_MS_,
    fp: rec.fp || null
  };
  removeMapping_(state, gId, rec.msId);
}

/* Bounded fingerprint comparison used by the create-candidate filter.  Two
 * records match when the ordinary field fingerprint object is deep-equal, which
 * covers the Google daily-recurrence case where the same logical task returns
 * under a FRESH id (see lifecycle.gs rotation rebind notes). */
function retiredPairFingerprintMatches_(retiredFp, liveFp) {
  if (!retiredFp || !liveFp) return false;
  if (typeof retiredFp !== 'object' || typeof liveFp !== 'object') return false;
  const retiredKeys = Object.keys(retiredFp).sort();
  const liveKeys = Object.keys(liveFp).sort();
  if (retiredKeys.length !== liveKeys.length) return false;
  for (let i = 0; i < retiredKeys.length; i++) {
    if (retiredKeys[i] !== liveKeys[i]) return false;
    if (retiredFp[retiredKeys[i]] !== liveFp[liveKeys[i]]) return false;
  }
  return true;
}

/* Build this round's retired-pair lookup.
 *
 * Ids are indexed for O(1) rejection.  Fingerprint records are kept as a flat
 * list rather than a signature index: two retired pairs can share the same key
 * SET while differing in values, and a signature-only index would drop one of
 * them.  The list is bounded by the 30-day retiredPairs TTL, so the scan stays
 * small and predictable. */
function buildRetiredPairGuard_(state) {
  const guard = { byGId: {}, byMsId: {}, records: [] };
  const table = (state && state.retiredPairs) || {};
  Object.keys(table).forEach(function(gId) {
    const rec = table[gId];
    if (!rec || typeof rec !== 'object') return;
    if (rec.gId) guard.byGId[String(rec.gId)] = true;
    if (rec.msId) guard.byMsId[String(rec.msId)] = true;
    if (rec.fp && typeof rec.fp === 'object') guard.records.push(rec);
  });
  return guard;
}

/* Live fingerprint for an unmapped candidate task, in the SAME shape and
 * algorithm `rec.fp` uses.
 *
 * This deliberately reuses ordinaryProjectGoogle_ / ordinaryProjectMicrosoft_ +
 * ordinaryFieldFp_ instead of hashing raw provider fields: the real baseline
 * fingerprints notes AFTER stripping the managed resource block and the
 * rendered time badge, and fingerprints `due` as a DATE only.  Re-deriving the
 * digest from raw fields would never equal a stored rec.fp and would silently
 * disable fingerprint-based anti-resurrection.
 *
 * `rec` is the retired record whose baseline we are comparing against; it
 * supplies the resource-block and time-badge context the projections need. */
function liveOrdinaryFingerprint_(task, side, rec) {
  const proj = side === 'google'
    ? ordinaryProjectGoogle_(task, rec || {}, null)
    : ordinaryProjectMicrosoft_(task, rec || {}, null);
  const fp = { v: ORDINARY_FP_VERSION_ };
  ORDINARY_SHARED_FIELDS_.forEach(function(field) {
    fp[field] = ordinaryFieldFp_(proj, field);
  });
  return fp;
}

/* True when this unmapped task must be held out of the create batch because it
 * matches retained evidence of an already-retired completed pair.
 *
 * Id match is authoritative BUT only while the task is still completed: a user
 * who re-opens a retired task is actively editing it and must be allowed
 * through, otherwise the edit would be silently swallowed.  Fingerprint match
 * exists for the Google daily-recurrence case where the same logical task
 * returns under a FRESH id, and applies the same still-completed condition. */
function isRetiredPairCandidate_(guard, gId, msId, task, side) {
  if (!guard) return false;
  // A re-opened task must be allowed through regardless of id evidence.
  if (!task || String(task.status || '') !== 'completed') return false;
  if (gId && guard.byGId[String(gId)]) return true;
  if (msId && guard.byMsId[String(msId)]) return true;
  const records = guard.records || [];
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec || !rec.fp) continue;
    let fp;
    try {
      fp = liveOrdinaryFingerprint_(task, side, rec);
    } catch (e) {
      // A fingerprint we cannot compute must not block creation; id evidence
      // above still applies.  Never fail a round on the guard path.
      return false;
    }
    if (retiredPairFingerprintMatches_(rec.fp, fp)) return true;
  }
  return false;
}

/* Effective cutoff for the completed-import block.
 *
 * Two independent sources raise it:
 *   - the ordinary retention deadline (`now - retentionDays`), which covers
 *     every completed task that is older than the window; and
 *   - `state.retentionPurgeWatermarkMs`, the newest completion timestamp ever
 *     evicted by RETENTION_PURGE.  The watermark is what closes the hole left
 *     by the 30-day `retiredPairs` TTL and by early eviction under state
 *     pressure: an evicted pair whose tombstone has expired is still blocked
 *     forever, without storing one entry per pair.
 *
 * A single scalar keeps Hot State flat; the 75 KB soft watermark is not
 * consumed by anti-resurrection evidence. */
function completedImportBlockCutoffMs_(state, nowMs) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const deadlineMs = now - completedRetentionDays_() * 24 * 60 * 60 * 1000;
  const raw = state && state.retentionPurgeWatermarkMs;
  const watermarkMs = Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : 0;
  return Math.max(deadlineMs, watermarkMs);
}

/* Per-round context for the completed-import block, or null when the block is
 * inactive.  Only PURGE mode may block: with retention OFF the engine keeps
 * its pre-2.0 behaviour and imports an unmapped completed task like any other.
 * Built once per round so the Script Property read is not repeated per task. */
function completedImportBlockContext_(state, nowMs) {
  if (completedRetentionMode_() !== COMPLETED_RETENTION_MODE_PURGE) return null;
  return { cutoffMs: completedImportBlockCutoffMs_(state, nowMs) };
}

/* True when this unmapped COMPLETED task must never be imported as a new
 * counterpart.
 *
 * Fail-closed on an unknown clock: a completed task whose completion timestamp
 * cannot be parsed is blocked rather than imported, because importing it is the
 * one outcome that cannot be undone by a later round.
 *
 * A re-opened task is not completed, so it is never blocked here; a recently
 * completed task is newer than the cutoff, so it still mirrors normally. */
function completedImportBlockedWith_(context, task, side) {
  if (!context) return false;
  if (!task || String(task.status || '') !== 'completed') return false;
  const completedAtMs = side === 'google'
    ? completedAtMsFromGoogleTask_(task)
    : completedAtMsFromMicrosoftTask_(task);
  if (completedAtMs === null) return true;
  return completedAtMs <= context.cutoffMs;
}

/* Sweep eligible completed pairs out of Hot State.
 *
 * Returns a bounded report for observability.  Never throws for an ordinary
 * data condition; a structurally broken state is left untouched so the strict
 * validators remain the single authority on state shape. */
function runCompletedRetentionSweep_(state, snap, roundId, startedAt, options) {
  const report = { mode: 'OFF', deadlineDays: 0, eligible: 0, purged: 0, skipped: 0 };
  if (!state || state.schema !== 4) return report;
  const mode = completedRetentionMode_();
  report.mode = mode;
  if (mode !== COMPLETED_RETENTION_MODE_PURGE) return report;
  // A fast incremental tick only sees pairs that carried delta evidence, so it
  // cannot tell an untouched ancient pair from an evicted one.  Eviction stays
  // on full reconciliation ticks.
  if (snap && snap.cadenceMode === 'fast') return report;
  const days = completedRetentionDays_();
  report.deadlineDays = days;
  const now = Date.now();
  const cutoffMs = now - days * 24 * 60 * 60 * 1000;
  const gTasksById = (snap && snap.gTasksById) || {};
  const msTasksById = (snap && snap.msTasksById) || {};
  const candidates = [];
  Object.keys(state.g2m || {}).sort().forEach(function(gId) {
    const rec = state.g2m[gId];
    if (!rec || !rec.msId) { report.skipped++; return; }
    const gTask = gTasksById[gId];
    const msTask = msTasksById[rec.msId];
    if (!gTask || !msTask) { report.skipped++; return; }
    if (!retentionEligiblePair_(rec, gTask, msTask, cutoffMs)) return;
    const laterCompleted = Math.max(
      completedAtMsFromGoogleTask_(gTask) || 0,
      completedAtMsFromMicrosoftTask_(msTask) || 0);
    candidates.push({ gId: gId, rec: rec, completedMs: laterCompleted });
  });
  report.eligible = candidates.length;
  if (!candidates.length) return report;
  // Oldest first, so pressure-mode eviction frees the most state per round.
  candidates.sort(function(a, b) {
    if (a.completedMs !== b.completedMs) return a.completedMs - b.completedMs;
    return a.gId < b.gId ? -1 : (a.gId > b.gId ? 1 : 0);
  });
  const max = Math.max(0, Number((options && options.maxPerRound) || RETENTION_PURGE_MAX_PER_ROUND));
  let purged = 0;
  let maxEvictedCompletedAtMs = 0;
  for (let i = 0; i < candidates.length && purged < max; i++) {
    if (startedAt && typeof remainingTimeOk_ === 'function' &&
        !remainingTimeOk_(startedAt, DESTRUCTIVE_OPERATION_RESERVE_MS)) break;
    purgeCompletedPair_(state, candidates[i].gId, candidates[i].rec, roundId, now);
    if (candidates[i].completedMs > maxEvictedCompletedAtMs) {
      maxEvictedCompletedAtMs = candidates[i].completedMs;
    }
    purged++;
  }
  report.purged = purged;
  if (purged > 0) {
    // Raise the anti-resurrection watermark monotonically.  It must never move
    // backwards: a later eviction of an older pair cannot lower the protection
    // already granted to a newer one.
    const existingWatermark = Number.isFinite(Number(state.retentionPurgeWatermarkMs))
      ? Number(state.retentionPurgeWatermarkMs) : 0;
    state.retentionPurgeWatermarkMs = Math.max(existingWatermark, maxEvictedCompletedAtMs);
    console.log('[Retention] PURGE evicted ' + purged + ' completed pair(s) (deadline ' + days +
      'd, eligible ' + candidates.length + ')');
  }
  return report;
}
