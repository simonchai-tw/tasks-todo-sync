/* Dual-Cadence Hybrid Incremental Sync.
 *
 * A fast incremental tick replaces the two full task-inventory reads with a
 * Google `updatedMin` read and a Microsoft Graph `/delta` read.  Every N-th
 * round stays a full reconciliation tick, because neither delta channel can
 * prove a hard deletion: Google Tasks has no hard-delete tombstone and Graph
 * `/delta` only reports removals it has observed.
 *
 * Hard fail-closed invariant: on any fast tick `snap.inventoryComplete` is
 * false, so every absence-based path (task deletion, list deletion, rotation
 * rebind, recurrence advance, retention sweep, subtask classification) is
 * suppressed by the gates that already exist.  A fast tick never infers
 * absence and never mutates deletion state.
 *
 * Provider neutrality: the watermarks are stored per provider list id and the
 * fetchers are the only place that knows about `updatedMin` / `deltaLink`.
 * A future CalDAV leg supplies a sync-token fetcher with the same return shape
 * (`{ items, removedIds, watermark }`) and nothing else changes.
 */

/* Raised when a stored Microsoft delta token is no longer accepted.  The caller
 * falls back to a full reconciliation tick and reseeds a fresh deltaLink. */
const CADENCE_DELTA_TOKEN_EXPIRED = 'CADENCE_DELTA_TOKEN_EXPIRED';

function ensureCadenceState_(state) {
  if (!state.cadence || typeof state.cadence !== 'object') {
    state.cadence = { roundCounter: 0, msDeltaLinks: {}, googleUpdatedMin: {} };
  }
  if (!Number.isInteger(state.cadence.roundCounter) || state.cadence.roundCounter < 0) {
    state.cadence.roundCounter = 0;
  }
  if (!state.cadence.msDeltaLinks || typeof state.cadence.msDeltaLinks !== 'object') {
    state.cadence.msDeltaLinks = {};
  }
  if (!state.cadence.googleUpdatedMin || typeof state.cadence.googleUpdatedMin !== 'object') {
    state.cadence.googleUpdatedMin = {};
  }
  return state.cadence;
}

function googleIncrementalWatermark_(state, gListId) {
  const cadence = state && state.cadence;
  const value = cadence && cadence.googleUpdatedMin && cadence.googleUpdatedMin[gListId];
  return typeof value === 'string' && value ? value : null;
}

function msDeltaLink_(state, msListId) {
  const cadence = state && state.cadence;
  const value = cadence && cadence.msDeltaLinks && cadence.msDeltaLinks[msListId];
  return typeof value === 'string' && value ? value : null;
}

/* Conditions that make a partial inventory unsafe regardless of watermarks.
 * Every one of these needs the complete picture to resolve correctly, so the
 * round falls back to a full reconciliation tick. */
function cadenceForcesFullRound_(state, snap) {
  if (!state) return true;
  if (state.taskCreateBatch) return true;
  if (state.bootstrap && state.bootstrap.status !== 'done') return true;
  if (state.listFaults && (Object.keys(state.listFaults.g || {}).length ||
      Object.keys(state.listFaults.ms || {}).length)) return true;
  if (Object.keys(state.taskMoveJournal || {}).length) return true;
  if (Object.keys(state.pendingListDeletions || {}).length) return true;
  if (Object.keys(state.listDeletionJournal || {}).length) return true;
  if (Object.keys(state.listCreateGuards || {}).length) return true;
  const listTombstones = state.listTombstones || {};
  if (Object.keys(listTombstones.g || {}).length ||
      Object.keys(listTombstones.ms || {}).length) return true;
  return false;
}

/* True when every active mapped list pair already carries both watermarks.  A
 * list that was created or re-paired since the last full tick has none, and a
 * fast tick over it would read an unfiltered baseline it cannot prove. */
function cadenceWatermarksReady_(state, activeGListIds) {
  const listMap = state.listMap || {};
  const gIds = Object.keys(listMap);
  if (!gIds.length) return false;
  for (let index = 0; index < gIds.length; index++) {
    const gListId = gIds[index];
    const msListId = listMap[gListId];
    if (!msListId) return false;
    if (activeGListIds && !activeGListIds[gListId]) continue;
    if (!googleIncrementalWatermark_(state, gListId)) return false;
    if (!msDeltaLink_(state, msListId)) return false;
  }
  return true;
}

/* Cadence router.  Returns 'fast' or 'full'.  The counter is advanced by
 * advanceCadenceRound_ at commit time, never here, so an aborted round cannot
 * shift the cadence. */
function cadenceTickMode_(state, activeGListIds) {
  const cadence = ensureCadenceState_(state);
  if (cadence.roundCounter === 0) return 'full';
  if (cadence.roundCounter % FULL_RECONCILIATION_EVERY_N_ROUNDS === 0) return 'full';
  if (cadenceForcesFullRound_(state, null)) return 'full';
  if (!cadenceWatermarksReady_(state, activeGListIds)) return 'full';
  return 'fast';
}

/* Advance the round counter.  Called only after the round reaches its final
 * commit, so a crash never consumes a cadence slot. */
function advanceCadenceRound_(state) {
  const cadence = ensureCadenceState_(state);
  cadence.roundCounter = cadence.roundCounter + 1;
  return cadence.roundCounter;
}

/* Persist the watermarks observed this round.  Called only on a successful
 * final commit: an aborted round must leave the previous watermarks in place,
 * otherwise the next fast tick would skip changes this round never applied. */
function commitCadenceWatermarks_(state, snap) {
  if (!state || !snap || !snap.cadenceWatermarks) return;
  const cadence = ensureCadenceState_(state);
  const observed = snap.cadenceWatermarks;
  Object.keys(observed.googleUpdatedMin || {}).forEach(function(gListId) {
    const value = observed.googleUpdatedMin[gListId];
    if (typeof value === 'string' && value) cadence.googleUpdatedMin[gListId] = value;
  });
  Object.keys(observed.msDeltaLinks || {}).forEach(function(msListId) {
    const value = observed.msDeltaLinks[msListId];
    if (typeof value === 'string' && value) cadence.msDeltaLinks[msListId] = value;
  });
  // Drop watermarks for lists that no longer exist so a removed pair cannot
  // keep a stale token alive forever.
  const liveMs = {};
  Object.keys(state.listMap || {}).forEach(function(gListId) {
    if (state.listMap[gListId]) liveMs[state.listMap[gListId]] = true;
  });
  Object.keys(cadence.msDeltaLinks).forEach(function(msListId) {
    if (!liveMs[msListId]) delete cadence.msDeltaLinks[msListId];
  });
  Object.keys(cadence.googleUpdatedMin).forEach(function(gListId) {
    if (!state.listMap || !state.listMap[gListId]) delete cadence.googleUpdatedMin[gListId];
  });
}

/* The `updatedMin` watermark to request next round.  It is the round start
 * instant minus the overlap, never a timestamp derived from the delta payload:
 * a payload maximum would move backwards on a quiet round and could then skip
 * a task whose `updated` was still settling. */
function nextGoogleIncrementalWatermark_(startedAt) {
  return new Date(Number(startedAt) - INCREMENTAL_UPDATED_MIN_OVERLAP_MS).toISOString();
}

/* Google Tasks `tasks.list` filtered by `updatedMin`, with deleted and hidden
 * tasks included so a soft tombstone and a completion both surface. */
function getGTasksIncremental_(listId, updatedMin) {
  const first = '/lists/' + encodeURIComponent(listId) +
    '/tasks?showCompleted=true&showHidden=true&showDeleted=true&maxResults=100' +
    '&updatedMin=' + encodeURIComponent(updatedMin);
  return getAllPages_(first, function(path) { return gFetch_(path); }, 'items', 'google');
}

/* Microsoft Graph `/delta` for one task list.  Returns the changed tasks, the
 * ids Graph reported as removed, and the deltaLink to use next round.
 *
 * A rejected token (HTTP 410 Gone, or the `syncStateNotFound` BadRequest shape)
 * raises CADENCE_DELTA_TOKEN_EXPIRED so the caller can fall back to a full
 * tick.  It is deliberately NOT allowed to reach isNotFoundError_, which
 * treats 410 as "this list is gone" and would isolate the list as faulted. */
function getMsTasksDelta_(listId, deltaLink) {
  const base = MS_TODO_BASE + '/' + encodeURIComponent(listId) + '/tasks/delta';
  let url = deltaLink || base;
  const items = [];
  const removedIds = [];
  let nextDeltaLink = null;
  const seen = {};
  let pageCount = 0;
  while (url) {
    if (RUN_STARTED_AT && !remainingTimeOk_(RUN_STARTED_AT, PAGINATION_RESERVE_MS)) {
      throw new Error('TIME_BUDGET_PAGINATION: insufficient time for another delta page.');
    }
    if (seen[url]) throw new Error('PAGINATION_LOOP: repeated delta nextLink.');
    if (pageCount >= PAGINATION_MAX_PAGES) throw new Error('PAGINATION_PAGE_CAP: delta page cap exceeded.');
    seen[url] = true;
    pageCount += 1;
    let page;
    try {
      page = graphFetch_(url, microsoftTaskRequestOptions_());
    } catch (e) {
      if (isMsDeltaTokenExpiredError_(e)) {
        const expired = new Error(CADENCE_DELTA_TOKEN_EXPIRED + ': ' + (e && e.message));
        expired.httpStatus = e && e.httpStatus;
        throw expired;
      }
      throw e;
    }
    if (!page || typeof page !== 'object' || Array.isArray(page)) {
      throw new Error('PAGINATION_MALFORMED_PAGE: delta page is not an object.');
    }
    if (page.value !== undefined && !Array.isArray(page.value)) {
      throw new Error('PAGINATION_MALFORMED_PAGE: delta value must be an array.');
    }
    (page.value || []).forEach(function(entry) {
      if (!entry || typeof entry !== 'object') return;
      if (entry['@removed'] !== undefined || !entry.id) {
        if (entry.id) removedIds.push(String(entry.id));
        return;
      }
      items.push(entry);
    });
    if (page['@odata.nextLink']) {
      url = page['@odata.nextLink'];
      continue;
    }
    nextDeltaLink = page['@odata.deltaLink'] || null;
    url = null;
  }
  if (!nextDeltaLink) {
    throw new Error('DELTA_LINK_MISSING: Microsoft Graph returned no @odata.deltaLink.');
  }
  return { items: items, removedIds: removedIds, deltaLink: nextDeltaLink };
}

/* Graph's own words for "this delta token is not usable".  A live census on
 * 2026-12-08 against a real stored token (tail flipped, truncated, replaced by
 * a garbage string) returned `httpStatus: 400`, `providerCode: "BadRequest"` and
 * the message `HTTP 400: Badly formed token.` for every one of them.  That
 * shape matches none of the three conditions below, so the round used to
 * hard-fail instead of degrading — and because the rejected token stays in
 * state, every later round failed the same way until the state was cleared by
 * hand.  An unusable token is exactly the situation the full-tick fallback
 * exists for, so the service's own wording is treated as the expiry signal. */
const MS_DELTA_TOKEN_REJECTED_PATTERN = /badly\s*formed\s*token|invalid\s*delta\s*token|delta\s*token\s*(?:is\s*)?(?:invalid|expired|not\s*found)/i;

function isMsDeltaTokenExpiredError_(e) {
  if (!e) return false;
  if (typeof e.httpStatus === 'number' && e.httpStatus === 410) return true;
  const code = String(e.providerCode || '');
  if (code && /syncStateNotFound/i.test(code)) return true;
  const message = String(e.message || '');
  if (/^HTTP 410(?:\b|:)/.test(message)) return true;
  return MS_DELTA_TOKEN_REJECTED_PATTERN.test(message);
}

/* Seed a fresh deltaLink for a list that has none (or whose token expired).
 * A tokenless delta call returns the complete current set plus the link. */
function seedMsDeltaLink_(listId) {
  return getMsTasksDelta_(listId, null).deltaLink;
}

/* The Microsoft list ids a fast tick must read.  Computed independently of
 * lists.gs so the proven full-inventory path keeps its own ordering (it must
 * still observe a Google list faulted by this round's own read). */
function cadenceMappedMsListIds_(state, activeGListIds) {
  const ids = [];
  const seen = {};
  Object.keys(state.listMap || {}).forEach(function(gListId) {
    if (activeGListIds && !activeGListIds[gListId]) return;
    if (isGListFaulted_(state, gListId)) return;
    const msListId = state.listMap[gListId];
    if (!msListId || isMsListFaulted_(state, msListId)) return;
    if (seen[msListId]) return;
    seen[msListId] = true;
    ids.push(msListId);
  });
  return ids;
}

/* Build this round's task inventory from the two delta channels.
 *
 * Returns false when the round must fall back to a full reconciliation tick;
 * nothing is written into the caller's containers in that case, so the proven
 * full path can run exactly as before.
 *
 * What a fast tick deliberately does NOT do:
 *   - it never marks an inventory list id complete, so no absence-based path
 *     (task deletion, list deletion, rotation, recurrence advance, retention,
 *     subtask classification) can fire;
 *   - it records provider tombstones as evidence only.  Deletion still runs on
 *     a full tick through the unchanged two-round confirmation contract, which
 *     is what keeps the 132-item fail-closed invariant intact.
 */
function applyIncrementalTaskInventory_(state, options) {
  const startedAt = options.startedAt;
  const containers = options.containers;
  const incrementalPairIds = options.incrementalPairIds;
  const cadenceWatermarks = options.cadenceWatermarks;

  const gTasks = {};
  const msTasks = {};
  const gListByTask = {};
  const msListByTask = {};
  const googleTombstoneIds = {};
  const msRemovedIds = {};

  for (const gList of options.gLists) {
    if (isGListFaulted_(state, gList.id)) continue;
    if (options.activeGListIds && !options.activeGListIds[gList.id]) continue;
    if (!remainingTimeOk_(startedAt, 90000)) throw new Error('TIME_BUDGET_SNAPSHOT');
    const watermark = googleIncrementalWatermark_(state, gList.id);
    if (!watermark) return false;
    // The change feed is the only provider-specific part of a fast tick: one
    // shape ({ items, removedIds, watermark }) for every leg.
    const changes = providerReadChanges_('google', gList.id, watermark, { startedAt: startedAt });
    changes.items.forEach(function(task) {
      if (!task || !task.id) return;
      gTasks[task.id] = task;
      gListByTask[task.id] = gList.id;
    });
    changes.removedIds.forEach(function(id) { googleTombstoneIds[String(id)] = true; });
    cadenceWatermarks.googleUpdatedMin[gList.id] = changes.watermark;
  }

  const msListIds = cadenceMappedMsListIds_(state, options.activeGListIds);
  for (const msListId of msListIds) {
    if (!remainingTimeOk_(startedAt, 90000)) throw new Error('TIME_BUDGET_SNAPSHOT');
    const deltaLink = msDeltaLink_(state, msListId);
    if (!deltaLink) return false;
    const changes = providerReadChanges_('microsoft', msListId, deltaLink, { startedAt: startedAt });
    changes.items.forEach(function(task) {
      if (!task || !task.id) return;
      msTasks[task.id] = task;
      msListByTask[task.id] = msListId;
    });
    changes.removedIds.forEach(function(id) { msRemovedIds[String(id)] = true; });
    cadenceWatermarks.msDeltaLinks[msListId] = changes.watermark;
  }

  // A changed pair can only be merged when BOTH sides are present, so the
  // unchanged counterpart is fetched directly.  A counterpart that is gone is
  // left absent on purpose: this tick must not act on that absence.
  const counterpartMissing = {};
  Object.keys(state.g2m || {}).forEach(function(gId) {
    const rec = state.g2m[gId];
    if (!rec || !rec.msId) return;
    const hasG = !!gTasks[gId];
    const hasMs = !!msTasks[rec.msId];
    if (!hasG && !hasMs) return;
    incrementalPairIds[gId] = true;
    if (hasG && !hasMs) {
      if (!remainingTimeOk_(startedAt, 45000)) throw new Error('TIME_BUDGET_RECONCILE');
      const task = providerGetTask_('microsoft', rec.msListId, rec.msId);
      if (task && task.id) {
        msTasks[task.id] = task;
        msListByTask[task.id] = rec.msListId;
      } else {
        counterpartMissing[gId] = true;
      }
    } else if (hasMs && !hasG) {
      if (!remainingTimeOk_(startedAt, 45000)) throw new Error('TIME_BUDGET_RECONCILE');
      const task = providerGetTask_('google', rec.gListId, gId);
      if (task && task.id) {
        gTasks[task.id] = task;
        gListByTask[task.id] = rec.gListId;
      } else {
        counterpartMissing[gId] = true;
      }
    }
  });

  // Creating from a partial view risks a duplicate, because the destination
  // list may already hold the counterpart under a mapping this tick cannot
  // see.  Any list that owns an unmapped delta task therefore gets one complete
  // read, merged into the same containers.
  const needsCompleteGoogle = {};
  const needsCompleteMs = {};
  Object.keys(gTasks).forEach(function(gId) {
    if (state.g2m[gId] || state.m2g[gId]) return;
    const destination = state.listMap[gListByTask[gId]];
    if (destination) needsCompleteMs[destination] = true;
  });
  Object.keys(msTasks).forEach(function(msId) {
    if (state.m2g[msId]) return;
    const gListId = Object.keys(state.listMap).find(function(id) {
      return state.listMap[id] === msListByTask[msId];
    });
    if (gListId) needsCompleteGoogle[gListId] = true;
  });
  Object.keys(needsCompleteMs).forEach(function(msListId) {
    if (!remainingTimeOk_(startedAt, 90000)) throw new Error('TIME_BUDGET_SNAPSHOT');
    providerGetTasks_('microsoft', msListId, {}).forEach(function(task) {
      if (!task || !task.id || msTasks[task.id]) return;
      msTasks[task.id] = task;
      msListByTask[task.id] = msListId;
    });
  });
  Object.keys(needsCompleteGoogle).forEach(function(gListId) {
    if (!remainingTimeOk_(startedAt, 90000)) throw new Error('TIME_BUDGET_SNAPSHOT');
    providerGetTasks_('google', gListId).forEach(function(task) {
      if (!task || !task.id || gTasks[task.id]) return;
      gTasks[task.id] = task;
      gListByTask[task.id] = gListId;
    });
  });

  Object.keys(gTasks).forEach(function(gId) { containers.gTasksById[gId] = gTasks[gId]; });
  Object.keys(msTasks).forEach(function(msId) { containers.msTasksById[msId] = msTasks[msId]; });
  Object.keys(gListByTask).forEach(function(gId) { containers.gListByTask[gId] = gListByTask[gId]; });
  Object.keys(msListByTask).forEach(function(msId) { containers.msListByTask[msId] = msListByTask[msId]; });
  return true;
}

/* A full reconciliation tick keeps its proven inventory path and additionally
 * seeds the watermarks the next fast tick needs.  A list whose task read
 * faulted gets no watermark, so the next round stays full for it. */
function seedFullRoundCadenceWatermarks_(state, options) {
  const cadenceWatermarks = options.cadenceWatermarks;
  (options.gLists || []).forEach(function(gList) {
    if (isGListFaulted_(state, gList.id)) return;
    if (!options.gTaskInventoryListIds[gList.id]) return;
    cadenceWatermarks.googleUpdatedMin[gList.id] =
      providerSeedWatermark_('google', gList.id, { startedAt: options.startedAt });
  });
  (options.msListIds || []).forEach(function(msListId) {
    if (isMsListFaulted_(state, msListId)) return;
    if (!options.msTaskInventoryListIds[msListId]) return;
    if (!remainingTimeOk_(options.startedAt, 45000)) return;
    try {
      cadenceWatermarks.msDeltaLinks[msListId] =
        providerSeedWatermark_('microsoft', msListId, { startedAt: options.startedAt });
    } catch (e) {
      // A list that cannot yield a deltaLink simply stays on full ticks; the
      // round itself must not fail because an optional accelerator was refused.
      console.warn('[Cadence] Could not seed a Microsoft deltaLink for ' + msListId +
        '; this list keeps using full reconciliation ticks. ' + (e && e.message));
    }
  });
}
