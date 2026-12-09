function newState_() {
  return {
    schema: 4,
    listMap: {},
    g2m: {},
    m2g: {},
    subtasks: {
      mappings: {},
      parents: {},
      createJournal: {},
      pendingDeletions: {},
      deletionJournal: {},
      moveJournal: {},
      conflicts: {},
      tombstones: { g: {}, ms: {} }
    },
    tombstones: { g: {}, m: {} },
    // A candidate is recorded during one complete sync. It cannot cause a remote
    // delete until a later, independently completed inventory confirms it again.
    pendingTaskDeletions: {},
    // A prepared journal is saved before every remote delete. This lets a later
    // run decide whether the delete completed if the final state save was lost.
    deletionJournal: {},
    // Durable cross-list move intent.  A prepared/creating record keeps a
    // remote create from being mistaken for an ordinary unmapped task, while
    // a created record lets a later run finish deleting the old counterpart.
    taskMoveJournal: {},
    taskCreateBatch: null,
    // Kept separately from list faults so delete-vs-edit does not hide a whole list.
    taskDeletionConflicts: {},
    // W2/W3 absence-state extensions (schema 4, additive).  Optional for migrated
    // schema 2/3 generations, but every freshly built state includes them so the
    // validators can rely on their shape.  See lifecycle.gs for the writer side.
    retiredPairs: {},
    absenceHolds: {},
    listCreateGuards: {},
    // W1c: durable per-pair mutation journal.  A provider mutation that is
    // refused leaves a hold here so the same payload is not PATCHed again every
    // round, and so an operator can abandon the pair explicitly.  Additive and
    // optional for migrated generations, like the absence tables above.
    mutationJournal: {},
    // W? — durable rotation cursor for the per-round M->G resource observation
    // budget (see sync.gs).  Additive and optional for migrated generations
    // (defaulted in normalizeState_); old schema<=3 fixtures read back fine.
    resourceObservationCursor: 0,
    // v1.2.0 — persistent convergence counter guarding rec.res.journal compaction.
    // A top-level scalar (not rec.res): field-merge.gs rebuilds rec.res mid-round,
    // which would silently drop a marker stored there.  Additive and optional for
    // migrated generations (defaulted in normalizeState_).
    resourceJournalConvergedRounds: 0,
    // v2.0 P4 — scalar anti-resurrection watermark for completed-task retention.
    // It records the newest completion timestamp ever evicted by RETENTION_PURGE
    // (including early eviction under state pressure), so the completed-import
    // block survives the 30-day retiredPairs TTL without storing one entry per
    // pair.  Additive and optional for migrated generations (defaulted in
    // normalizeState_), exactly like the counters above.
    retentionPurgeWatermarkMs: 0,
    // Dual-cadence.  roundCounter drives the fast/full router;
    // the two watermark tables are what a fast tick needs before it may run.
    // Additive and optional for migrated generations (defaulted by
    // ensureCadenceState_), like the counters above.
    cadence: { roundCounter: 0, msDeltaLinks: {}, googleUpdatedMin: {} },
    timeBridgeJournal: null,
    deadLetterJournal: [],
    pendingEventDeletions: [],
    deadLetterEventDeletions: [],
    // List lifecycle state is intentionally separate from task deletion.  A
    // list candidate owns its pair while it is pending/journaled/conflicted,
    // which prevents the ordinary planner from recreating a survivor.
    listPairMeta: {},
    pendingListDeletions: {},
    listDeletionJournal: {},
    listDeletionConflicts: {},
    // Provider IDs are opaque, so canonical ID tombstones and normalized-name
    // guards must never share a key space.  Keeping name guards in their own
    // mirrored maps makes an ID such as `name:shared` completely ordinary.
    listTombstones: { g: {}, ms: {} },
    listTombstoneNames: { g: {}, ms: {} },
    listFaults: { g: {}, ms: {} },
    // Cold-start bootstrap gate (schema 4, additive; optional for migrated
    // generations — defaulted in normalizeState_).  A fresh or re-installed
    // project starts 'pending': the first round adopts same-title pairs on
    // both sides instead of duplicating them, and every remaining one-sided
    // create is held until the user confirms the plan in the web wizard.
    // 2026-10-03: reinstalling the cloud project duplicated every task because
    // both sides of an empty state looked like unmapped sources to
    // taskCreateBatchCandidates_ (fail-closed gate added in sync.gs).
    bootstrap: { status: 'pending', plan: null, adoptedCount: 0, confirmedAt: null },
    health: {
      lastSuccessfulSyncAt: null,
      lastFailedSyncAt: null,
      lastErrorMessage: null,
      consecutiveFailures: 0,
      // Round IDs distinguish a fenced checkpoint from a final successful
      // commit after an Apps Script interruption.
      lastSuccessfulRoundId: null,
      roundFenceProjectionId: null
    },
    updatedAt: null
  };
}

function assertKnownObjectKeys_(value, allowed, label, errorCode) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  Object.keys(value).forEach(function(key) {
    if (allowed.indexOf(key) >= 0) return;
    throw new Error((errorCode || 'STATE_MALFORMED') + ': ' + label + ' contains unknown field ' + key + '; overwrite refused.');
  });
}

function assertListMapOneToOne_(state, errorCode) {
  const seenMicrosoft = {};
  const listMap = state && state.listMap;
  if (!listMap || typeof listMap !== 'object' || Array.isArray(listMap)) return;
  Object.keys(listMap).forEach(function(gListId) {
    const msListId = listMap[gListId];
    if (!gListId || typeof msListId !== 'string' || !msListId) {
      throw new Error((errorCode || 'STATE_MALFORMED') + ': listMap contains an invalid list ID; overwrite refused.');
    }
    if (seenMicrosoft[msListId] && seenMicrosoft[msListId] !== gListId) {
      throw new Error((errorCode || 'STATE_MALFORMED') + ': listMap is not one-to-one; Microsoft list ' +
        msListId + ' is mapped to both ' + seenMicrosoft[msListId] + ' and ' + gListId + '.');
    }
    seenMicrosoft[msListId] = gListId;
  });
}

function assertStrictSchema3StateShape_(state, errorCode) {
  if (!state || state.schema !== 3) return;
  const allowedTopLevel = [
    'schema', 'listMap', 'g2m', 'm2g', 'tombstones', 'pendingTaskDeletions',
    'deletionJournal', 'taskMoveJournal', 'taskCreateBatch', 'taskDeletionConflicts', 'listPairMeta',
    'pendingListDeletions', 'listDeletionJournal', 'listDeletionConflicts',
    'listTombstones', 'listTombstoneNames', 'listFaults', 'health', 'updatedAt',
    'retiredPairs', 'absenceHolds', 'listCreateGuards', 'mutationJournal',
    'resourceObservationCursor', 'resourceJournalConvergedRounds',
    'retentionPurgeWatermarkMs',
    'timeBridgeJournal', 'deadLetterJournal', 'pendingEventDeletions', 'deadLetterEventDeletions',
    'cadence'
  ];
  assertKnownObjectKeys_(state, allowedTopLevel, 'state', errorCode);
  if (state.taskCreateBatch !== undefined && state.taskCreateBatch !== null && !validTaskCreateBatch_(state.taskCreateBatch)) {
    throw new Error((errorCode || 'STATE_MALFORMED') + ': taskCreateBatch has an invalid structured shape; overwrite refused.');
  }
  const recordFields = {
    g2m: ['msId', 'gListId', 'msListId', 'gUpdated', 'msUpdated'],
    pendingTaskDeletions: ['gId', 'msId', 'missingSide', 'gListId', 'msListId', 'gUpdated', 'msUpdated',
      'firstConfirmedAt', 'lastConfirmedAt', 'lastRoundId', 'confirmations', 'providerProven'],
    deletionJournal: ['phase', 'gId', 'msId', 'missingSide', 'gListId', 'msListId', 'gUpdated', 'msUpdated',
      'preparedAt', 'lastBlockedReason', 'lastBlockedAt', 'providerProven'],
    taskMoveJournal: ['phase', 'gId', 'oldMsId', 'newMsId', 'gListId', 'oldMsListId',
      'targetMsListId', 'gUpdated', 'oldMsUpdated', 'preparedAt', 'fingerprint',
      'correlationId', 'uncertainConfirmations', 'lastRoundId', 'lastBlockedReason', 'lastBlockedAt'],
    taskDeletionConflicts: ['at', 'reason', 'msId', 'gListId', 'msListId'],
    listPairMeta: ['gListId', 'msListId', 'gTitle', 'msTitle', 'gFingerprint', 'msFingerprint',
      'gDeletable', 'msDeletable', 'autoBothLiveProvenAt'],
    pendingListDeletions: ['key', 'gListId', 'msListId', 'gTitle', 'msTitle', 'missingSide', 'gLive', 'msLive',
      'status', 'gDefault', 'msDefault', 'tracked', 'tombstoned',
      'gFingerprint', 'msFingerprint', 'survivorFingerprint', 'taskPairs', 'taskFingerprint', 'deletable',
      'confirmations', 'lastRoundId', 'firstConfirmedAt', 'lastConfirmedAt'],
    listDeletionJournal: ['key', 'gListId', 'msListId', 'gTitle', 'msTitle', 'missingSide', 'gLive', 'msLive',
      'status', 'gDefault', 'msDefault', 'tracked', 'tombstoned',
      'gFingerprint', 'msFingerprint', 'survivorFingerprint', 'taskPairs', 'taskFingerprint', 'deletable',
      'confirmations', 'lastRoundId', 'firstConfirmedAt', 'lastConfirmedAt', 'phase', 'preparedAt',
      'lastBlockedReason', 'lastBlockedAt'],
    listDeletionConflicts: ['at', 'reason', 'gListId', 'msListId', 'gTitle', 'msTitle', 'gName', 'msName'],
    tombstones: ['at', 'source'],
    listTombstones: ['at', 'source', 'gListId', 'msListId', 'gName', 'msName'],
    listTombstoneNames: ['at', 'source', 'gListId', 'msListId', 'gName', 'msName']
  };
  Object.keys(recordFields).forEach(function(field) {
    const table = state[field];
    if (!table || typeof table !== 'object' || Array.isArray(table)) return;
    if (field === 'tombstones' || field === 'listTombstones' || field === 'listTombstoneNames') {
      ['g', field === 'tombstones' ? 'm' : 'ms'].forEach(function(side) {
        const sideTable = table[side];
        if (!sideTable || typeof sideTable !== 'object' || Array.isArray(sideTable)) return;
        Object.keys(sideTable).forEach(function(key) {
          assertKnownObjectKeys_(sideTable[key], recordFields[field], field + '.' + side + '[' + key + ']', errorCode);
        });
      });
      return;
    }
    Object.keys(table).forEach(function(key) {
      assertKnownObjectKeys_(table[key], recordFields[field], field + '[' + key + ']', errorCode);
    });
  });
}

// Schema 2 is accepted only as the deployed pre-list-lifecycle format.  It
// must not be a bypass for arbitrary fields that would be written back as a
// self-corrupting schema-3 state on the next save.  Task-delete evidence was
// already documented as backward-compatible, so it remains explicitly known.

function assertStrictSchema2StateShape_(state, errorCode) {
  if (!state || state.schema !== 2) return;
  const allowedTopLevel = [
    'schema', 'listMap', 'g2m', 'm2g', 'tombstones', 'pendingTaskDeletions',
    'deletionJournal', 'taskDeletionConflicts', 'listFaults', 'health', 'updatedAt'
  ];
  assertKnownObjectKeys_(state, allowedTopLevel, 'schema=2 state', errorCode);
  const recordFields = {
    g2m: ['msId', 'gListId', 'msListId', 'gUpdated', 'msUpdated'],
    pendingTaskDeletions: ['gId', 'msId', 'missingSide', 'gListId', 'msListId', 'gUpdated', 'msUpdated',
      'firstConfirmedAt', 'lastConfirmedAt', 'lastRoundId', 'confirmations', 'providerProven'],
    deletionJournal: ['phase', 'gId', 'msId', 'missingSide', 'gListId', 'msListId', 'gUpdated', 'msUpdated',
      'preparedAt', 'lastBlockedReason', 'lastBlockedAt', 'providerProven'],
    taskDeletionConflicts: ['at', 'reason', 'msId', 'gListId', 'msListId'],
    tombstones: ['at', 'source'],
    listFaults: ['at', 'reason', 'gListId', 'msListId', 'gListTitle', 'msListTitle']
  };
  ['listMap', 'm2g'].forEach(function(field) {
    const table = state[field];
    if (!table || typeof table !== 'object' || Array.isArray(table)) {
      throw new Error((errorCode || 'STATE_MALFORMED') + ': schema=2 ' + field + ' must be an object.');
    }
    Object.keys(table).forEach(function(key) {
      if (typeof table[key] !== 'string') {
        throw new Error((errorCode || 'STATE_MALFORMED') + ': schema=2 ' + field + '[' + key + '] must be a string.');
      }
    });
  });
  if (!state.health || typeof state.health !== 'object' || Array.isArray(state.health)) {
    throw new Error((errorCode || 'STATE_MALFORMED') + ': schema=2 health must be an object.');
  }
  assertKnownObjectKeys_(state.health,
    ['lastSuccessfulSyncAt', 'lastFailedSyncAt', 'lastErrorMessage', 'consecutiveFailures',
      'lastSuccessfulRoundId', 'roundFenceProjectionId'],
    'schema=2 health', errorCode);
  Object.keys(recordFields).forEach(function(field) {
    const table = state[field];
    if (table === undefined) return;
    if (!table || typeof table !== 'object' || Array.isArray(table)) {
      throw new Error((errorCode || 'STATE_MALFORMED') + ': schema=2 ' + field + ' must be an object.');
    }
    if (field === 'tombstones') {
      assertKnownObjectKeys_(table, ['g', 'm'], 'schema=2 tombstones', errorCode);
      ['g', 'm'].forEach(function(side) {
        const sideTable = table[side];
        if (sideTable === undefined) return;
        if (!sideTable || typeof sideTable !== 'object' || Array.isArray(sideTable)) {
          throw new Error((errorCode || 'STATE_MALFORMED') + ': schema=2 tombstones must contain g/m objects.');
        }
        Object.keys(sideTable).forEach(function(key) {
          assertKnownObjectKeys_(sideTable[key], recordFields[field], field + '.' + side + '[' + key + ']', errorCode);
        });
      });
      return;
    }
    if (field === 'listFaults') {
      assertKnownObjectKeys_(table, ['g', 'ms'], 'schema=2 listFaults', errorCode);
      ['g', 'ms'].forEach(function(side) {
        const sideTable = table[side];
        if (!sideTable || typeof sideTable !== 'object' || Array.isArray(sideTable)) {
          throw new Error((errorCode || 'STATE_MALFORMED') + ': schema=2 listFaults must contain g/ms objects.');
        }
        Object.keys(sideTable).forEach(function(key) {
          assertKnownObjectKeys_(sideTable[key], recordFields[field], field + '.' + side + '[' + key + ']', errorCode);
        });
      });
      return;
    }
    Object.keys(table).forEach(function(key) {
      assertKnownObjectKeys_(table[key], recordFields[field], field + '[' + key + ']', errorCode);
    });
  });
}

function validMoveCorrelationId_(value) {
  // Utilities.getUuid() produces the canonical UUID form.  Do not accept an
  // arbitrary non-empty string here: a malformed marker would otherwise turn a
  // stale journal into a potentially adoptable remote task.
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function newMoveCorrelationId_() {
  if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.getUuid === 'function') {
    const value = Utilities.getUuid();
    if (validMoveCorrelationId_(value)) return value;
    throw new Error('MOVE_CORRELATION_GENERATION_FAILED: Utilities.getUuid() did not return a valid UUID.');
  }
  // Node tests do not provide Apps Script Utilities.  This fallback is never
  // used in Apps Script, but keeps the pure synchronizer testable there.
  function hex(count) {
    let value = '';
    while (value.length < count) value += Math.floor(Math.random() * 0x100000000).toString(16);
    return value.slice(0, count);
  }
  return hex(8) + '-' + hex(4) + '-4' + hex(3) + '-8' + hex(3) + '-' + hex(12);
}

function validTaskCreateBatch_(batch) {
  if (!batch || typeof batch !== 'object' || Array.isArray(batch) ||
      !validMoveCorrelationId_(batch.batchId) ||
      ['google_to_microsoft', 'microsoft_to_google'].indexOf(batch.direction) < 0 ||
      ['PREPARED', 'CLEANUP_PENDING'].indexOf(batch.phase) < 0 ||
      !validTimestampMs_(batch.preparedAt) || !Array.isArray(batch.items) ||
      batch.items.length < 1 || batch.items.length > TASK_CREATE_BATCH_SIZE) return false;
  if (Object.keys(batch).some(function(key) {
    return ['batchId', 'direction', 'phase', 'items', 'preparedAt'].indexOf(key) < 0;
  })) return false;
  return batch.items.every(function(item) {
    return item && typeof item === 'object' && !Array.isArray(item) &&
      !Object.keys(item).some(function(key) {
        return ['uuid', 'sourceListId', 'sourceTaskId', 'destinationListId',
          'sourceFingerprint', 'payloadJson', 'sentinel', 'originalGoogleNotes'].indexOf(key) < 0;
      }) &&
      validMoveCorrelationId_(item.uuid) &&
      typeof item.sourceListId === 'string' && !!item.sourceListId &&
      typeof item.sourceTaskId === 'string' && !!item.sourceTaskId &&
      typeof item.destinationListId === 'string' && !!item.destinationListId &&
      typeof item.sourceFingerprint === 'string' && !!item.sourceFingerprint &&
      typeof item.payloadJson === 'string' && !!item.payloadJson &&
      (batch.direction === 'google_to_microsoft' ||
        (typeof item.sentinel === 'string' && !!item.sentinel &&
         typeof item.originalGoogleNotes === 'string'));
  });
}

function normalizeStateV3_(state) {
  if (state === undefined || state === null) return newState_();
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new Error('STATE_MALFORMED: Sync state must be an object; overwrite refused.');
  }
  if (state.schema !== 2 && state.schema !== 3) {
    throw new Error('STATE_SCHEMA_UNSUPPORTED: Only schema=2 or schema=3 is supported; overwrite refused.');
  }
  // Validate the deployed schema 2 shape before its additive migration, then
  // validate the complete schema 3 lifecycle state. Silently ignoring a
  // typoed journal can recreate a remotely deleted list or task.
  assertStrictSchema2StateShape_(state, 'STATE_MALFORMED');
  assertStrictSchema3StateShape_(state, 'STATE_MALFORMED');
  const isSchema2 = state.schema === 2;
  // Schema 2 has no list lifecycle provenance.  Upgrade only by adding empty
  // fields; never infer proof or discard unknown malformed values.
  if (isSchema2) state.schema = 3;
  if (state.taskCreateBatch === undefined) state.taskCreateBatch = null;
  if (state.taskCreateBatch !== undefined && state.taskCreateBatch !== null && !validTaskCreateBatch_(state.taskCreateBatch)) {
    throw new Error('STATE_MALFORMED: taskCreateBatch invalid; overwrite refused.');
  }
  const requiredObjects = [
    'listMap', 'g2m', 'm2g', 'tombstones', 'pendingTaskDeletions',
    'deletionJournal', 'taskDeletionConflicts', 'listFaults', 'health'
  ];
  requiredObjects.forEach(function(field) {
    if (state[field] === undefined) state[field] = {};
    if (!state[field] || typeof state[field] !== 'object' || Array.isArray(state[field])) {
      throw new Error('STATE_MALFORMED: ' + field + ' must be an object; overwrite refused.');
    }
  });
  ['taskMoveJournal', 'listPairMeta', 'pendingListDeletions', 'listDeletionJournal',
    'listDeletionConflicts'].forEach(function(field) {
    if (state[field] === undefined) state[field] = {};
    if (!state[field] || typeof state[field] !== 'object' || Array.isArray(state[field])) {
      throw new Error('STATE_MALFORMED: ' + field + ' must be an object; overwrite refused.');
    }
  });
  if (state.listTombstones === undefined) state.listTombstones = { g: {}, ms: {} };
  if (!state.listTombstones || typeof state.listTombstones !== 'object' || Array.isArray(state.listTombstones) ||
      !state.listTombstones.g || typeof state.listTombstones.g !== 'object' || Array.isArray(state.listTombstones.g) ||
      !state.listTombstones.ms || typeof state.listTombstones.ms !== 'object' || Array.isArray(state.listTombstones.ms)) {
    throw new Error('STATE_MALFORMED: listTombstones must contain g/ms objects; overwrite refused.');
  }
  if (state.listTombstoneNames === undefined) {
    if (!isSchema2) {
      throw new Error('STATE_MALFORMED: schema=3 is missing listTombstoneNames; name protections will not be inferred or rebuilt.');
    }
    state.listTombstoneNames = { g: {}, ms: {} };
  }
  if (!state.listTombstoneNames || typeof state.listTombstoneNames !== 'object' || Array.isArray(state.listTombstoneNames) ||
      !state.listTombstoneNames.g || typeof state.listTombstoneNames.g !== 'object' || Array.isArray(state.listTombstoneNames.g) ||
      !state.listTombstoneNames.ms || typeof state.listTombstoneNames.ms !== 'object' || Array.isArray(state.listTombstoneNames.ms)) {
    throw new Error('STATE_MALFORMED: listTombstoneNames must contain g/ms objects; overwrite refused.');
  }
  if (!state.tombstones.g || typeof state.tombstones.g !== 'object' || Array.isArray(state.tombstones.g) ||
      !state.tombstones.m || typeof state.tombstones.m !== 'object' || Array.isArray(state.tombstones.m)) {
    throw new Error('STATE_MALFORMED: tombstones must contain g/m objects; overwrite refused.');
  }
  if (!state.listFaults.g || typeof state.listFaults.g !== 'object' || Array.isArray(state.listFaults.g) ||
      !state.listFaults.ms || typeof state.listFaults.ms !== 'object' || Array.isArray(state.listFaults.ms)) {
    throw new Error('STATE_MALFORMED: listFaults must contain g/ms objects; overwrite refused.');
  }
  // A schema-2 state becomes schema=3 above. Re-run strict validation only
  // after every additive default is present, so no unknown top-level or task
  // lifecycle record can be silently persisted into a future self-corruption.
  assertStrictSchema3StateShape_(state, 'STATE_MALFORMED');
  assertListMapOneToOne_(state, 'STATE_MALFORMED');
  validateLoadedListDeletionState_(state);
  state.health.lastSuccessfulSyncAt = state.health.lastSuccessfulSyncAt || null;
  state.health.lastFailedSyncAt = state.health.lastFailedSyncAt || null;
  // Rewrite legacy raw error text at the load boundary before any inspection
  // report can expose it. The stored field remains a string for compatibility.
  state.health.lastErrorMessage = state.health.lastErrorMessage ?
    redactHealthErrorMessage_(state.health.lastErrorMessage) : null;
  state.health.consecutiveFailures = state.health.consecutiveFailures || 0;
  state.health.lastSuccessfulRoundId = state.health.lastSuccessfulRoundId || null;
  state.health.roundFenceProjectionId = state.health.roundFenceProjectionId || null;
  // Do not rebuild reverse mappings during a migration.  Repairing a corrupt
  // state by deleting information can recreate remotely deleted objects.
  Object.keys(state.pendingTaskDeletions).forEach(function(gId) {
    const pending = state.pendingTaskDeletions[gId];
    if (!state.g2m[gId]) {
      throw new Error('STATE_MALFORMED: pendingTaskDeletions[' + gId + '] has no mapping; overwrite refused.');
    }
    // A ready 2/2 candidate must already have a prepared deletion journal.
    // Legacy residue has no proof that its second round completed, so discard
    // it entirely: the next sync must begin a fresh 1/2 confirmation.
    if (pending && Number(pending.confirmations || 0) > 1) {
      // Ready task candidates have never been durable proof (a journal is the
      // only safe second-round state), including in old in-memory test/state
      // exports. Discard this specific legacy task residue; schema-3 list
      // lifecycle fields remain strict and are never normalized away.
      delete state.pendingTaskDeletions[gId];
    }
  });
  Object.keys(state.taskDeletionConflicts).forEach(function(gId) {
    if (!state.g2m[gId]) {
      throw new Error('STATE_MALFORMED: taskDeletionConflicts[' + gId + '] has no mapping; overwrite refused.');
    }
  });
  Object.keys(state.taskMoveJournal).forEach(function(gId) {
    const journal = state.taskMoveJournal[gId];
    const mapping = state.g2m[gId];
    const validMovePhases = ['creating', 'retry_create', 'created'];
    if (!journal || !mapping || journal.gId !== gId || journal.oldMsId !== mapping.msId ||
        journal.oldMsListId !== mapping.msListId || !journal.targetMsListId ||
      !journal.gListId || !journal.preparedAt || !validMoveFingerprint_(journal.fingerprint) ||
        validMovePhases.indexOf(journal.phase) < 0 ||
        (journal.phase === 'created' && !journal.newMsId) ||
        !Number.isInteger(Number(journal.uncertainConfirmations || 0)) ||
        Number(journal.uncertainConfirmations || 0) < 0 ||
        Number(journal.uncertainConfirmations || 0) > 2 ||
        (Object.prototype.hasOwnProperty.call(journal, 'correlationId') &&
          !validMoveCorrelationId_(journal.correlationId))) {
      throw new Error('STATE_MALFORMED: taskMoveJournal[' + gId +
        '] is inconsistent with its mapping or lacks restoration evidence; overwrite refused.');
    }
  });
  return state;
}

function truncateLabel_(value, max) {
  value = String(value || '');
  max = max || 80;
  return value.length <= max ? value : value.slice(0, max) + '…';
}

function utf8ByteLength_(value) {
  // Mirrors the UTF-8 byte length produced by TextEncoder without depending
  // on TextEncoder, Utilities, or Buffer (Apps Script and Node differ here).
  // Lone surrogate code units are encoded as U+FFFD, matching TextEncoder.
  const text = String(value);
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const codeUnit = text.charCodeAt(i);
    if (codeUnit < 0x80) {
      bytes += 1;
    } else if (codeUnit < 0x800) {
      bytes += 2;
    } else if (codeUnit >= 0xD800 && codeUnit <= 0xDBFF &&
        i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function assertPropertyStorePreflight_(props, replacements) {
  const projected = Object.assign({}, props.getProperties() || {});
  Object.keys(replacements).forEach(function(key) {
    const value = String(replacements[key]);
    const valueBytes = utf8ByteLength_(value);
    if (valueBytes > PROPERTY_VALUE_SAFE_LIMIT_BYTES) {
      throw new Error('STATE_PROPERTY_VALUE_LIMIT: a state property would exceed the safe per-value limit.');
    }
    projected[key] = value;
  });
  const bytes = Object.keys(projected).reduce(function(total, key) {
    return total + utf8ByteLength_(key) + utf8ByteLength_(projected[key]);
  }, 0);
  if (bytes > PROPERTY_STORE_SAFE_LIMIT_BYTES) {
    throw new Error('STATE_STORE_LIMIT: projected User Properties usage exceeds the safe storage limit.');
  }
  return bytes;
}

function propertyStoreUsageBytes_(props) {
  const values = props.getProperties() || {};
  return Object.keys(values).reduce(function(total, key) {
    return total + utf8ByteLength_(key) + utf8ByteLength_(values[key]);
  }, 0);
}

function validStateGenerationId_(generation) {
  // Generation IDs are used only as a suffix in Properties keys.  Keep the
  // accepted legacy alphabet small enough that a manifest cannot redirect a
  // read or cleanup toward an arbitrary key family.
  return typeof generation === 'string' && /^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/.test(generation) &&
    generation.length <= 128;
}

function validStateGenerationCount_(count) {
  return Number.isInteger(Number(count)) && Number(count) >= 1 &&
    Number(count) <= MAX_STATE_GENERATION_CHUNKS;
}

function parseStatePointerManifest_(raw, errorCode) {
  const code = errorCode || 'STATE_MANIFEST_CORRUPT';
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (e) {
    throw new Error(code + ': State manifest cannot be parsed.');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      !validStateGenerationId_(manifest.generation) || !validStateGenerationCount_(manifest.count) ||
      (manifest.previousGeneration !== null && manifest.previousGeneration !== undefined &&
        !validStateGenerationId_(manifest.previousGeneration))) {
    throw new Error(code + ': State manifest has an invalid generation or chunk count.');
  }
  if (!hasLegacyStateCodec_(manifest)) assertStateCodecManifest_(manifest, code);
  return manifest;
}

function requireStateUtilities_() {
  if (typeof Utilities === 'undefined' || !Utilities ||
      typeof Utilities.newBlob !== 'function' ||
      typeof Utilities.gzip !== 'function' ||
      typeof Utilities.ungzip !== 'function' ||
      typeof Utilities.base64Encode !== 'function' ||
      typeof Utilities.base64Decode !== 'function' ||
      typeof Utilities.computeDigest !== 'function' ||
      !Utilities.DigestAlgorithm || !Utilities.DigestAlgorithm.SHA_256) {
    throw new Error('STATE_CODEC_UNAVAILABLE: Apps Script Utilities gzip and SHA-256 support is required.');
  }
}

function stateDigest_(json) {
  requireStateUtilities_();
  const charset = Utilities.Charset && Utilities.Charset.UTF_8;
  const digest = charset
    ? Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, json, charset)
    : Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, json);
  return Utilities.base64Encode(digest);
}

function encodeStateGeneration_(value) {
  const startedAt = Date.now();
  requireStateUtilities_();
  try {
    const json = JSON.stringify(value);
    const uncompressedUtf8Bytes = utf8ByteLength_(json);
    if (uncompressedUtf8Bytes > MAX_STATE_UNCOMPRESSED_BYTES) {
      throw new Error('STATE_UNCOMPRESSED_LIMIT: State JSON exceeds the safe decoded-size limit.');
    }
    const compressed = Utilities.gzip(Utilities.newBlob(json, 'application/json'));
    return {
      encoded: Utilities.base64Encode(compressed.getBytes()),
      codec: STATE_CODEC_GZIP_BASE64,
      codecVersion: STATE_CODEC_VERSION,
      integrity: {
        algorithm: STATE_INTEGRITY_ALGORITHM,
        encoding: STATE_INTEGRITY_ENCODING,
        value: stateDigest_(json)
      },
      uncompressedUtf8Bytes: uncompressedUtf8Bytes
    };
  } finally {
    recordStateCodecCall_('encode', startedAt);
  }
}

function hasLegacyStateCodec_(manifest) {
  return !Object.prototype.hasOwnProperty.call(manifest, 'codec') &&
    !Object.prototype.hasOwnProperty.call(manifest, 'codecVersion') &&
    !Object.prototype.hasOwnProperty.call(manifest, 'integrity') &&
    !Object.prototype.hasOwnProperty.call(manifest, 'uncompressedUtf8Bytes');
}

function assertStateCodecManifest_(manifest, errorCode) {
  const code = errorCode || 'STATE_CODEC_CORRUPT';
  if (manifest.codec !== STATE_CODEC_GZIP_BASE64 || manifest.codecVersion !== STATE_CODEC_VERSION ||
      !manifest.integrity || typeof manifest.integrity !== 'object' || Array.isArray(manifest.integrity) ||
      manifest.integrity.algorithm !== STATE_INTEGRITY_ALGORITHM ||
      manifest.integrity.encoding !== STATE_INTEGRITY_ENCODING ||
      typeof manifest.integrity.value !== 'string' || !manifest.integrity.value ||
      !Number.isInteger(Number(manifest.uncompressedUtf8Bytes)) ||
      Number(manifest.uncompressedUtf8Bytes) < 0 ||
      Number(manifest.uncompressedUtf8Bytes) > MAX_STATE_UNCOMPRESSED_BYTES) {
    throw new Error(code + ': State generation has an unknown or incomplete codec manifest.');
  }
}

function stateCodecEvidenceMatches_(left, right) {
  return !!left && !!right && left.codec === right.codec &&
    left.codecVersion === right.codecVersion && !!left.integrity && !!right.integrity &&
    left.integrity.algorithm === right.integrity.algorithm &&
    left.integrity.encoding === right.integrity.encoding &&
    left.integrity.value === right.integrity.value &&
    Number(left.uncompressedUtf8Bytes) === Number(right.uncompressedUtf8Bytes);
}

function stateGenerationManifest_(props, prefix, pointerManifest, errorCode) {
  const code = errorCode || 'STATE_CODEC_CORRUPT';
  const raw = props.getProperty(prefix + 'meta');
  if (!raw) {
    if (!pointerManifest || hasLegacyStateCodec_(pointerManifest)) return pointerManifest || {};
    throw new Error(code + ': State generation codec metadata is missing.');
  }
  let generationManifest;
  try {
    generationManifest = JSON.parse(raw);
  } catch (e) {
    throw new Error(code + ': State generation codec metadata cannot be parsed.');
  }
  assertStateCodecManifest_(generationManifest, code);
  // Restore targets intentionally have no mutable pointer manifest to compare:
  // their own generation metadata is the complete codec contract.
  if (!pointerManifest) return generationManifest;
  if (!hasLegacyStateCodec_(pointerManifest) && !stateCodecEvidenceMatches_(pointerManifest, generationManifest)) {
    throw new Error(code + ': State manifest codec evidence does not match its generation.');
  }
  if (hasLegacyStateCodec_(pointerManifest)) {
    throw new Error(code + ': Legacy state manifest cannot point at a coded generation.');
  }
  return generationManifest;
}

function protectedStateGenerations_(props) {
  const protectedGenerations = [];
  const rawCurrent = props.getProperty(STATE_KEY + '_manifest');
  if (rawCurrent) {
    const current = parseStatePointerManifest_(rawCurrent, 'STATE_MANIFEST_CORRUPT');
    protectedGenerations.push(current.generation);
  }
  const restoreGeneration = successfulRoundRestoreGeneration_(props);
  if (restoreGeneration) protectedGenerations.push(restoreGeneration);
  return protectedGenerations.filter(function(generation, index, all) {
    return all.indexOf(generation) === index;
  });
}

function reclaimOrphanedStateGenerations_(props) {
  const generations = protectedStateGenerations_(props);
  const keepPrefixes = generations.map(function(generation) {
    return STATE_KEY + '_gen_' + generation + '_';
  });
  const orphanKeys = props.getKeys().filter(function(key) {
    if (key.indexOf(STATE_KEY + '_gen_') !== 0) return false;
    return !keepPrefixes.some(function(prefix) { return key.indexOf(prefix) === 0; });
  });
  orphanKeys.forEach(function(key) { props.deleteProperty(key); });
}

function assertCompleteStateGenerationKeys_(props, prefix, count, manifest, errorCode) {
  const code = errorCode || 'STATE_CODEC_CORRUPT';
  const expected = {};
  for (let i = 0; i < count; i++) expected[prefix + i] = true;
  expected[prefix + 'count'] = true;
  const hasMeta = props.getProperty(prefix + 'meta') !== null;
  if (hasMeta) expected[prefix + 'meta'] = true;
  if (hasMeta === hasLegacyStateCodec_(manifest)) {
    throw new Error(code + ': State generation codec metadata does not match its manifest.');
  }
  const unknown = props.getKeys().filter(function(key) {
    return key.indexOf(prefix) === 0 && !expected[key];
  });
  if (unknown.length) {
    throw new Error(code + ': State generation has unexpected or excess chunks.');
  }
}

function decodeStateGeneration_(encoded, manifest, errorCode) {
  const code = errorCode || 'STATE_CODEC_CORRUPT';
  if (hasLegacyStateCodec_(manifest)) {
    return JSON.parse(decodeURIComponent(encoded));
  }
  assertStateCodecManifest_(manifest, code);
  const startedAt = Date.now();
  requireStateUtilities_();
  try {
    let json;
    try {
      const compressed = Utilities.newBlob(Utilities.base64Decode(encoded), 'application/gzip');
      json = Utilities.ungzip(compressed).getDataAsString();
    } catch (e) {
      throw new Error(code + ': State generation cannot be decompressed.');
    }
    if (utf8ByteLength_(json) !== Number(manifest.uncompressedUtf8Bytes)) {
      throw new Error(code + ': State generation uncompressed length check failed.');
    }
    if (stateDigest_(json) !== manifest.integrity.value) {
      throw new Error(code + ': State generation integrity check failed.');
    }
    try {
      return JSON.parse(json);
    } catch (e) {
      throw new Error(code + ': State generation JSON cannot be parsed.');
    }
  } finally {
    recordStateCodecCall_('decode', startedAt);
  }
}

function saveBlobAtomic_(baseKey, value) {
  const props = PropertiesService.getUserProperties();
  // A successful-round recovery target can be older than the ordinary prior
  // checkpoint. Read it before any write so cleanup never deletes that target.
  const oldManifestRaw = props.getProperty(baseKey + '_manifest');
  let previousGeneration = null;
  if (oldManifestRaw) {
    try {
      previousGeneration = baseKey === STATE_KEY
        ? (parseStatePointerManifest_(oldManifestRaw, 'STATE_MANIFEST_CORRUPT'), null)
        : JSON.parse(oldManifestRaw).generation || null;
    } catch (e) {
      if (baseKey === STATE_KEY) throw e;
      previousGeneration = null;
    }
  }
  // Only the durable sync state uses the new codec.  This helper is also used
  // by diagnostic/test blobs, whose legacy wire format remains intentionally
  // unchanged so this migration cannot alter any unrelated storage contract.
  const stateEncoding = baseKey === STATE_KEY ? encodeStateGeneration_(value) : null;
  const encoded = stateEncoding ? stateEncoding.encoded : encodeURIComponent(JSON.stringify(value));
  // A failed batch write can leave chunks whose manifest was never promoted.
  // Remove only generations not protected by fully validated current/previous
  // or successful-round pointers, before calculating the next peak usage.
  // Encoding happens first so an invalid new state never changes storage.
  if (baseKey === STATE_KEY) reclaimOrphanedStateGenerations_(props);
  let generation = String(Date.now()) + '_' + Math.floor(Math.random() * 1000000);
  let uniquenessAttempts = 0;
  while (props.getProperty(baseKey + '_gen_' + generation + '_count') !== null) {
    uniquenessAttempts += 1;
    if (uniquenessAttempts > 10) {
      throw new Error('STATE_GENERATION_ID_COLLISION: could not allocate a unique state generation.');
    }
    generation = String(Date.now()) + '_' + Math.floor(Math.random() * 1000000);
  }
  const prefix = baseKey + '_gen_' + generation + '_';
  const batch = {};
  let count = 0;
  for (let i = 0; i < encoded.length; i += CHUNK_SIZE) {
    batch[prefix + count] = encoded.slice(i, i + CHUNK_SIZE);
    count++;
  }
  batch[prefix + 'count'] = String(count);
  const manifest = {
    generation: generation,
    count: count,
    previousGeneration: previousGeneration
  };
  if (stateEncoding) {
    manifest.codec = stateEncoding.codec;
    manifest.codecVersion = stateEncoding.codecVersion;
    manifest.integrity = stateEncoding.integrity;
    manifest.uncompressedUtf8Bytes = stateEncoding.uncompressedUtf8Bytes;
    // Unlike the mutable pointer manifest, this follows the generation. It is
    // required for successful-round restore, which may target a generation
    // that stopped being current several saves ago.
    batch[prefix + 'meta'] = JSON.stringify({
      codec: stateEncoding.codec,
      codecVersion: stateEncoding.codecVersion,
      integrity: stateEncoding.integrity,
      uncompressedUtf8Bytes: stateEncoding.uncompressedUtf8Bytes
    });
  }
  const manifestValue = JSON.stringify(manifest);
  const prospectiveWrites = Object.assign({}, batch);
  prospectiveWrites[baseKey + '_manifest'] = manifestValue;
  // Cleanup only happens after a manifest has been durably replaced, so do
  // not subtract old chunks here. This rejects a write before any new chunk
  // when its short-lived peak would be unsafe.
  const projectedStoreBytes = assertPropertyStorePreflight_(props, prospectiveWrites);
  recordStateSaveCall_(baseKey);
  props.setProperties(batch, false);
  props.setProperty(baseKey + '_manifest', manifestValue);
  cleanupOldGenerations_(props, baseKey, generation, null,
    baseKey === STATE_KEY ? successfulRoundGenerations_(props) : []);
  if (baseKey === STATE_KEY) maybeSendStoragePressureAlert_(props, projectedStoreBytes);
  return generation;
}

function loadBlobAtomic_(baseKey) {
  const props = PropertiesService.getUserProperties();
  const rawManifest = props.getProperty(baseKey + '_manifest');
  if (!rawManifest) return null;
  try {
    const manifest = baseKey === STATE_KEY
      ? parseStatePointerManifest_(rawManifest, 'STATE_MANIFEST_CORRUPT')
      : JSON.parse(rawManifest);
    const prefix = baseKey + '_gen_' + manifest.generation + '_';
    if (baseKey === STATE_KEY) {
      assertCompleteStateGenerationKeys_(props, prefix, Number(manifest.count), manifest, 'STATE_CODEC_CORRUPT');
    }
    const parts = [];
    for (let i = 0; i < manifest.count; i++) {
      const piece = props.getProperty(prefix + i);
      if (piece === null) throw new Error('missing chunk ' + i);
      parts.push(piece);
    }
    const generationManifest = baseKey === STATE_KEY
      ? stateGenerationManifest_(props, prefix, manifest, 'STATE_CODEC_CORRUPT')
      : manifest;
    return baseKey === STATE_KEY
      ? decodeStateGeneration_(parts.join(''), generationManifest, 'STATE_CODEC_CORRUPT')
      : JSON.parse(decodeURIComponent(parts.join('')));
  } catch (e) {
    console.error('[Storage] Read failed: ' + e.message);
    return null;
  }
}

function cleanupOldGenerations_(props, baseKey, keepGeneration, previousGeneration, retainedGenerations) {
  const keepPrefixes = [baseKey + '_gen_' + keepGeneration + '_'];
  if (previousGeneration) {
    keepPrefixes.push(baseKey + '_gen_' + previousGeneration + '_');
  }
  (retainedGenerations || []).forEach(function(generation) {
    if (generation) keepPrefixes.push(baseKey + '_gen_' + generation + '_');
  });
  const deleteKeys = props.getKeys().filter(function(key) {
    if (key.indexOf(baseKey + '_gen_') !== 0) return false;
    return !keepPrefixes.some(function(prefix) {
      return key.indexOf(prefix) === 0;
    });
  });
  deleteKeys.forEach(function(key) {
    props.deleteProperty(key);
  });
}

function saveState_(state) {
  state.updatedAt = new Date().toISOString();
  return saveBlobAtomic_(STATE_KEY, state);
}

function validSuccessfulRoundEntry_(entry) {
  return !!entry && typeof entry === 'object' &&
    validStateGenerationId_(entry.generation) &&
    typeof entry.roundId === 'string' && !!entry.roundId;
}

function successfulRoundManifest_(props) {
  const raw = props.getProperty(SUCCESSFUL_ROUND_MANIFEST_KEY);
  if (!raw) return null;
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (e) {
    throw new Error('STATE_SUCCESSFUL_ROUND_MANIFEST_CORRUPT: Successful-round restore pointer cannot be parsed.');
  }
  if (!manifest || manifest.version !== 1 || !validSuccessfulRoundEntry_(manifest.current) ||
      (manifest.previous !== null && manifest.previous !== undefined && !validSuccessfulRoundEntry_(manifest.previous))) {
    throw new Error('STATE_SUCCESSFUL_ROUND_MANIFEST_CORRUPT: Successful-round restore pointer has an invalid format.');
  }
  return manifest;
}

function successfulRoundGenerations_(props) {
  const manifest = successfulRoundManifest_(props);
  if (!manifest) return [];
  const target = successfulRoundRestoreGeneration_(props, manifest);
  return target ? [target] : [];
}

function successfulRoundRestoreGeneration_(props, successful) {
  const manifest = successful || successfulRoundManifest_(props);
  if (!manifest) return null;
  const rawCurrent = props.getProperty(STATE_KEY + '_manifest');
  if (!rawCurrent) {
    throw new Error('STATE_RESTORE_UNAVAILABLE: Current-state manifest is required to select a successful restore target.');
  }
  const current = parseStatePointerManifest_(rawCurrent, 'STATE_MANIFEST_CORRUPT');
  const target = current.generation === manifest.current.generation
    ? (manifest.previous && manifest.previous.generation)
    : manifest.current.generation;
  if (!target) return null;
  if (!validStateGenerationId_(target)) {
    throw new Error('STATE_SUCCESSFUL_ROUND_MANIFEST_CORRUPT: Successful-round restore pointer has an invalid generation.');
  }
  const prefix = STATE_KEY + '_gen_' + target + '_';
  const count = Number(props.getProperty(prefix + 'count'));
  if (!validStateGenerationCount_(count)) {
    throw new Error('STATE_RESTORE_CORRUPT: Successful-round restore target is missing or incomplete.');
  }
  for (let i = 0; i < count; i++) {
    if (props.getProperty(prefix + i) === null) {
      throw new Error('STATE_RESTORE_CORRUPT: Successful-round restore target is missing or incomplete.');
    }
  }
  return target;
}

function loadStateGeneration_(props, generation, errorCode) {
  if (!validStateGenerationId_(generation)) {
    throw new Error((errorCode || 'STATE_RESTORE_CORRUPT') + ': Target generation has an invalid ID.');
  }
  const prefix = STATE_KEY + '_gen_' + generation + '_';
  const count = Number(props.getProperty(prefix + 'count'));
  if (!validStateGenerationCount_(count)) {
    throw new Error((errorCode || 'STATE_RESTORE_CORRUPT') + ': Target generation has no valid count.');
  }
  const parts = [];
  // Restore has no mutable base manifest to compare against. Its own metadata
  // is nevertheless mandatory for gzip generations and prohibited for legacy.
  const rawMeta = props.getProperty(prefix + 'meta');
  const restoreManifest = rawMeta ? { codec: STATE_CODEC_GZIP_BASE64 } : {};
  assertCompleteStateGenerationKeys_(props, prefix, count, restoreManifest,
    errorCode || 'STATE_RESTORE_CORRUPT');
  for (let i = 0; i < count; i++) {
    const piece = props.getProperty(prefix + i);
    if (piece === null) throw new Error((errorCode || 'STATE_RESTORE_CORRUPT') + ': Target generation is missing chunk ' + i + '.');
    parts.push(piece);
  }
  let manifest;
  try {
    // Codec metadata is generation-local because a successful-round pointer
    // may deliberately target an older retained generation.
    manifest = stateGenerationManifest_(props, prefix, null,
      errorCode || 'STATE_RESTORE_CORRUPT');
    return normalizeState_(decodeStateGeneration_(parts.join(''), manifest, errorCode || 'STATE_RESTORE_CORRUPT'));
  } catch (e) {
    if (String(e.message || '').indexOf(errorCode || 'STATE_RESTORE_CORRUPT') === 0) throw e;
    throw new Error((errorCode || 'STATE_RESTORE_CORRUPT') + ': Target generation cannot be read. ' + String(e && e.message ? e.message : e));
  }
}

function currentStateGeneration_(props) {
  const raw = props.getProperty(STATE_KEY + '_manifest');
  if (!raw) throw new Error('STATE_RESTORE_UNAVAILABLE: Current-state manifest not found.');
  const manifest = parseStatePointerManifest_(raw, 'STATE_RESTORE_CORRUPT');
  return manifest.generation;
}

function recordSuccessfulSyncRound_(roundId, generation) {
  const props = PropertiesService.getUserProperties();
  if (typeof generation !== 'string' || !generation) {
    throw new Error('STATE_SUCCESSFUL_ROUND_GENERATION_REQUIRED: A successful sync round must reference a verified final-state generation.');
  }
  const existing = successfulRoundManifest_(props);
  if (existing && existing.current.generation === generation && existing.current.roundId === roundId) return true;
  if (existing && existing.current.generation === generation) {
    throw new Error('STATE_SUCCESSFUL_ROUND_MANIFEST_CORRUPT: The same state generation maps to different successful rounds.');
  }
  const next = {
    version: 1,
    current: { generation: generation, roundId: roundId, committedAt: new Date().toISOString() },
    previous: existing ? existing.current : null
  };
  props.setProperty(SUCCESSFUL_ROUND_MANIFEST_KEY, JSON.stringify(next));
  const written = successfulRoundManifest_(props);
  if (!written || written.current.generation !== generation || written.current.roundId !== roundId) {
    throw new Error('STATE_SUCCESSFUL_ROUND_MANIFEST_WRITE_FAILED: Successful-round restore pointer could not be verified.');
  }
  // Drop obsolete ordinary checkpoints only after the new durable pointer was
  // verified. Its current and previous entries remain protected by cleanup.
  const rawCurrentManifest = props.getProperty(STATE_KEY + '_manifest');
  if (!rawCurrentManifest) {
    throw new Error('STATE_SUCCESSFUL_ROUND_MANIFEST_WRITE_FAILED: Current-state manifest is missing.');
  }
  const currentManifest = parseStatePointerManifest_(rawCurrentManifest,
    'STATE_SUCCESSFUL_ROUND_MANIFEST_WRITE_FAILED');
 cleanupOldGenerations_(props, STATE_KEY, currentManifest.generation, null,
 successfulRoundGenerations_(props));
  return true;
}

function syncRoundFenceStatus_() {
  const raw = PropertiesService.getUserProperties().getProperty(ROUND_FENCE_KEY);
  if (!raw) return { active: false };
  try {
    const fence = JSON.parse(raw);
    return {
      active: true,
      valid: !!fence && typeof fence === 'object' && typeof fence.roundId === 'string' && !!fence.roundId &&
        ['arming', 'active'].indexOf(fence.phase) >= 0,
      roundId: fence && fence.roundId || null,
      startedAt: fence && fence.startedAt || null,
      phase: fence && fence.phase || null
    };
  } catch (e) {
    return { active: true, valid: false, roundId: null, startedAt: null, phase: null };
  }
}

function assertNoActiveSyncRoundFence_(code) {
  const fence = syncRoundFenceStatus_();
  if (fence.active) {
    throw new Error((code || 'STATE_CHANGE') +
      '_ROUND_FENCE_ACTIVE: The previous sync round did not complete its durable commit; run syncAll() to recover safely.');
  }
}

function openSyncRoundFence_(roundId) {
  const props = PropertiesService.getUserProperties();
  const expectedRoundId = String(roundId || Date.now());
  SYNC_ROUND_FENCE_ACTIVE_ = false;
  SYNC_ROUND_FENCE_ROUND_ID_ = null;
  SYNC_ROUND_PROOF_BASELINE_ = null;
  try {
    props.setProperty(ROUND_FENCE_KEY, JSON.stringify({
      roundId: expectedRoundId,
      startedAt: new Date().toISOString(),
      // The immediately following durable projection changes this to active.
      // A crash while arming has made no current-round proof durable.
      phase: 'arming'
    }));
    const written = JSON.parse(props.getProperty(ROUND_FENCE_KEY) || 'null');
    if (!written || written.roundId !== expectedRoundId || written.phase !== 'arming') {
      throw new Error('round fence read-back mismatch');
    }
  } catch (e) {
    SYNC_ROUND_FENCE_ACTIVE_ = false;
    throw new Error('SYNC_ROUND_FENCE_SET_FAILED: Could not create the sync safety fence; stopped before inventory. ' + e.message);
  }
  SYNC_ROUND_FENCE_ACTIVE_ = true;
  SYNC_ROUND_FENCE_ROUND_ID_ = expectedRoundId;
}

function activateSyncRoundFence_(roundId) {
  const props = PropertiesService.getUserProperties();
  const expectedRoundId = String(roundId || SYNC_ROUND_FENCE_ROUND_ID_ || '');
  const raw = props.getProperty(ROUND_FENCE_KEY);
  let fence;
  try {
    fence = JSON.parse(raw || 'null');
  } catch (e) {
    fence = null;
  }
  if (!fence || fence.roundId !== expectedRoundId || fence.phase !== 'arming') {
    throw new Error('SYNC_ROUND_FENCE_ACTIVATE_FAILED: Sync fence could not transition from arming to active.');
  }
  fence.phase = 'active';
  props.setProperty(ROUND_FENCE_KEY, JSON.stringify(fence));
  const written = syncRoundFenceStatus_();
  if (!written.active || !written.valid || written.roundId !== expectedRoundId || written.phase !== 'active') {
    throw new Error('SYNC_ROUND_FENCE_ACTIVATE_FAILED: Sync fence active read-back does not match.');
  }
}

function clearSyncRoundFence_() {
  const props = PropertiesService.getUserProperties();
  try {
    props.deleteProperty(ROUND_FENCE_KEY);
    if (props.getProperty(ROUND_FENCE_KEY)) {
      throw new Error('round fence property still exists');
    }
  } catch (e) {
    // Keep the execution-local flag true as well. The next sync verifies the
    // durable state before selecting final-commit recovery or the safe baseline.
    throw new Error('SYNC_ROUND_FENCE_CLEAR_FAILED: Final state was saved but the safety fence could not be cleared; the next round will verify durable state before recovering safely. ' + e.message);
  }
  SYNC_ROUND_FENCE_ACTIVE_ = false;
  SYNC_ROUND_FENCE_ROUND_ID_ = null;
  SYNC_ROUND_PROOF_BASELINE_ = null;
}

function exactJournalListPairMeta_(state) {
  const preserved = {};
  ensureListDeletionState_(state);
  Object.keys(state.listDeletionJournal || {}).forEach(function(key) {
    const journal = state.listDeletionJournal[key];
    if (!journal || ['prepared', 'paused'].indexOf(journal.phase) < 0 ||
        !hasExactUniqueListMapPair_(state, journal.gListId, journal.msListId)) return;
    const meta = state.listPairMeta[key];
    if (meta && meta.gListId === journal.gListId && meta.msListId === journal.msListId) {
      preserved[key] = cloneTaskDeletionValue_(meta);
    }
  });
  return preserved;
}

function sameTaskDeletionCandidate_(before, current) {
  if (!before || !current) return false;
  return ['gId', 'msId', 'missingSide', 'gListId', 'msListId', 'gUpdated', 'msUpdated'].every(function(field) {
    return before[field] === current[field];
  });
}

function roundBaselineTaskCandidates_(state, baseline) {
  const preserved = {};
  const pending = state.pendingTaskDeletions || {};
  Object.keys((baseline && baseline.pendingTaskDeletions) || {}).forEach(function(gId) {
    const before = baseline.pendingTaskDeletions[gId];
    const current = pending[gId];
    // Keep only an unchanged pre-round observation. A reappearance, explicit
    // pause, conflict, or changed missing-side scenario removes it instead of
    // resurrecting stale deletion proof.
    if (sameTaskDeletionCandidate_(before, current) && state.g2m[gId]) {
      preserved[gId] = cloneTaskDeletionValue_(before);
    }
  });
  return preserved;
}

function roundBaselineListCandidates_(state, baseline) {
  const preserved = {};
  const pending = state.pendingListDeletions || {};
  Object.keys((baseline && baseline.pendingListDeletions) || {}).forEach(function(key) {
    const before = baseline.pendingListDeletions[key];
    const current = pending[key];
    if (listDeletionScenarioMatches_(before, current) &&
        state.listMap[before.gListId] === before.msListId) {
      preserved[key] = cloneTaskDeletionValue_(before);
    }
  });
  return preserved;
}

function strippedVolatileProofState_(state, baseline, roundId) {
  const projected = cloneTaskDeletionValue_(state);
  ensureTaskDeletionState_(projected);
  ensureListDeletionState_(projected);
  // A journal is separately durable delete intent. It is the sole exception:
  // recovery needs its exact historical pair meta to classify a remote-success
  // one-sided delete as fresh both-missing, but malformed/rebound journals get
  // no provenance and therefore fail closed.
  projected.listPairMeta = exactJournalListPairMeta_(state);
  projected.pendingTaskDeletions = roundBaselineTaskCandidates_(state, baseline);
  projected.pendingListDeletions = roundBaselineListCandidates_(state, baseline);
  if (roundId) projected.health.roundFenceProjectionId = roundId;
  return projected;
}

function persistSyncState_(state, options) {
  const finalCommit = !!(options && options.finalCommit);
  if (SYNC_ROUND_FENCE_ACTIVE_ && !finalCommit) {
    return saveState_(strippedVolatileProofState_(state, SYNC_ROUND_PROOF_BASELINE_, SYNC_ROUND_FENCE_ROUND_ID_));
  }
  return saveState_(state);
}

function beginSyncRoundProofProjection_(state, roundId, pendingTaskDeletions, pendingListDeletions) {
  SYNC_ROUND_PROOF_BASELINE_ = {
    pendingTaskDeletions: cloneTaskDeletionValue_(pendingTaskDeletions || {}),
    pendingListDeletions: cloneTaskDeletionValue_(pendingListDeletions || {})
  };
  persistSyncState_(state);
  activateSyncRoundFence_(roundId);
}

function sanitizePreexistingSyncRoundFence_(state) {
  const fence = syncRoundFenceStatus_();
  if (!fence.active) return state;
  // This runs before opening the new fence and before every inventory/remote
  // call. Persist first; clear second. A clear failure leaves the old fence
  // for an idempotent repeat and blocks the new round.
  if (!fence.valid) {
    // No verified round identity means no way to distinguish a final commit
    // from volatile proof. Retain the legacy fail-closed behavior.
    const sanitized = strippedVolatileProofState_(state);
    saveState_(sanitized);
    clearSyncRoundFence_();
    return sanitized;
  }
  if (fence.phase === 'arming') {
    // Arming precedes the first inventory/API call. If a hard stop lands in
    // that tiny window, the current state is still the prior completed state.
    clearSyncRoundFence_();
    return state;
  }
  const health = state.health || {};
  if (health.lastSuccessfulRoundId === fence.roundId) {
    // The final main-state commit won the race with the crash. Repair a missed
    // successful-round pointer before releasing the fence.
    const props = PropertiesService.getUserProperties();
    recordSuccessfulSyncRound_(fence.roundId, currentStateGeneration_(props));
    clearSyncRoundFence_();
    return state;
  }
  if (health.roundFenceProjectionId === fence.roundId) {
    // This is the durable non-final projection written immediately after the
    // fence was armed. It contains only the round-start proof baseline.
    clearSyncRoundFence_();
    return state;
  }
  // State created before the projection protocol has no trustworthy marker.
  // Keep the old fail-closed migration path rather than treating a checkpoint
  // as a successful round.
  const sanitized = strippedVolatileProofState_(state);
  saveState_(sanitized);
  clearSyncRoundFence_();
  return sanitized;
}

function loadStateForSync_() {
  const props = PropertiesService.getUserProperties();
  const rawManifest = props.getProperty(STATE_KEY + '_manifest');
  if (!rawManifest) {
    return newState_();
  }
  const raw = loadBlobAtomic_(STATE_KEY);
  if (!raw) {
    throw new Error('STATE_CORRUPT: State exists but cannot be read. Run exportRawSyncState() and pause syncing.');
  }
  return normalizeState_(raw);
}

function loadStateForInspection_() {
  const props = PropertiesService.getUserProperties();
  const rawManifest = props.getProperty(STATE_KEY + '_manifest');
  const raw = loadBlobAtomic_(STATE_KEY);
  if (rawManifest && !raw) {
    return { corrupt: true, state: newState_() };
  }
  try {
    return { corrupt: false, state: normalizeState_(raw) };
  } catch (e) {
    // Inspection must never make malformed resurrection evidence invisible.
    // Keep mutation paths fail-closed in loadStateForSync_, but allow health
    // to report bounded list-tombstone direction/alias reason codes.
    return {
      corrupt: true,
      state: newState_(),
      listTombstoneIntegrityIssues: listTombstoneIntegrityIssues_(raw)
    };
  }
}

function tombstoneEvidenceIsUnexpired_(record, now) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return true;
  const at = Number(record.at);
  // Malformed tombstone evidence is deliberately retained by cleanup and must
  // therefore also survive import/restore until an operator reviews it.
  if (!isFinite(at)) return true;
  return at > now - TOMBSTONE_TTL_MS;
}

function assertTombstoneEvidencePreserved_(current, replacement, now) {
  now = now === undefined ? Date.now() : now;
  const replacementTask = replacement && replacement.tombstones || {};
  [
    { current: current.tombstones || {}, replacement: replacementTask, sides: ['g', 'm'], label: 'task tombstone' }
  ].forEach(function(group) {
    group.sides.forEach(function(side) {
      const currentSide = group.current[side] || {};
      const replacementSide = group.replacement[side] || {};
      Object.keys(currentSide).forEach(function(idOrName) {
        const existing = currentSide[idOrName];
        if (!tombstoneEvidenceIsUnexpired_(existing, now)) return;
        const incoming = replacementSide[idOrName];
        const oldAt = existing && typeof existing === 'object' ? Number(existing.at) : NaN;
        const newAt = incoming && typeof incoming === 'object' ? Number(incoming.at) : NaN;
        const preserved = incoming && typeof incoming === 'object' && !Array.isArray(incoming) &&
          (isFinite(oldAt) ? isFinite(newAt) && newAt >= oldAt :
            JSON.stringify(incoming) === JSON.stringify(existing));
        if (!preserved) {
          throw new Error('STATE_TOMBSTONE_PRESERVATION_REQUIRED: ' + group.label + ' ' + side +
            '[' + idOrName + '] has not expired; import/restore must not remove or roll back its resurrection evidence.');
        }
      });
    });
  });
  assertListTombstoneCanonicalsPreserved_(current, replacement, now);
}

// List tombstones reserve an exact cross-provider pair, not merely whichever
// individual ID happened to be used as a storage key.  Import/restore must
// therefore not accept a newer, integrity-valid split such as g-old↔ms-new
// plus g-new↔ms-old. Name guards are derived from these canonicals and may be
// repointed only when their underlying canonical evidence survives.

function assertListTombstoneCanonicalsPreserved_(current, replacement, now) {
  const currentTombstones = current && current.listTombstones || {};
  const replacementTombstones = replacement && replacement.listTombstones || {};
  ['g', 'ms'].forEach(function(side) {
    const currentSide = currentTombstones[side] || {};
    const replacementSide = replacementTombstones[side] || {};
    Object.keys(currentSide).forEach(function(id) {
      const existing = currentSide[id];
      const expectedId = side === 'g' ? existing && existing.gListId : existing && existing.msListId;
      // A loaded current state is already strict, but keep this helper
      // conservative if it is called directly by an administrative test/tool.
      if (id !== expectedId || !tombstoneEvidenceIsUnexpired_(existing, now)) return;
      const incoming = replacementSide[id];
      const oldAt = existing && typeof existing === 'object' ? Number(existing.at) : NaN;
      const newAt = incoming && typeof incoming === 'object' ? Number(incoming.at) : NaN;
      const sameCanonical = incoming && typeof incoming === 'object' && !Array.isArray(incoming) &&
        incoming.gListId === existing.gListId && incoming.msListId === existing.msListId &&
        incoming.gName === existing.gName && incoming.msName === existing.msName &&
        incoming.source === existing.source;
      const atLeastAsNew = isFinite(oldAt) ? isFinite(newAt) && newAt >= oldAt :
        JSON.stringify(incoming) === JSON.stringify(existing);
      if (!sameCanonical || !atLeastAsNew) {
        throw new Error('STATE_TOMBSTONE_PRESERVATION_REQUIRED: list tombstone ' + side + '[' + id +
          '] has not expired; import/restore must not split, rebind, rename, or roll back its exact-pair resurrection evidence.');
      }
    });
  });
}

function assertHistoricListGuardsPreserved_(current, replacement) {
  const currentGuards = current && current.listDeletionConflicts || {};
  const replacementGuards = replacement && replacement.listDeletionConflicts || {};
  Object.keys(currentGuards).forEach(function(key) {
    const existing = currentGuards[key];
    if (!existing || existing.reason !== 'LIST_REPAIR_HISTORIC_PAIR_GUARD') return;
    const incoming = replacementGuards[key];
    const oldAt = durableEvidenceTimestampMs_(existing.at);
    const newAt = incoming && durableEvidenceTimestampMs_(incoming.at);
    const samePairAndNames = incoming && incoming.reason === existing.reason &&
      incoming.gListId === existing.gListId && incoming.msListId === existing.msListId &&
      (incoming.gTitle || incoming.gName || '') === (existing.gTitle || existing.gName || '') &&
      (incoming.msTitle || incoming.msName || '') === (existing.msTitle || existing.msName || '');
    const atLeastAsNew = oldAt !== null ? newAt !== null && newAt >= oldAt :
      JSON.stringify(incoming) === JSON.stringify(existing);
    if (!samePairAndNames || !atLeastAsNew) {
      throw new Error('STATE_HISTORIC_GUARD_PRESERVATION_REQUIRED: repair historic pair ' + key +
        ' still blocks automatic recreation; import/restore must not remove, rebind, or roll back its reservation evidence.');
    }
  });
}

// Repair guards are written with ISO timestamps, while tombstones use epoch
// milliseconds.  Replacement preflight must compare both forms; treating an
// ISO timestamp as malformed would accept only byte-identical guard records
// and make a genuinely newer safe state impossible to import.

function durableEvidenceTimestampMs_(value) {
  const numberValue = Number(value);
  if (isFinite(numberValue)) return numberValue;
  if (typeof value !== 'string' || !value) return null;
  const parsed = Date.parse(value);
  return isNaN(parsed) ? null : parsed;
}

function sameEvidenceFields_(existing, incoming, fields) {
  return !!existing && typeof existing === 'object' && !Array.isArray(existing) &&
    !!incoming && typeof incoming === 'object' && !Array.isArray(incoming) && fields.every(function(field) {
    return existing[field] === incoming[field];
  });
}

function sameEvidenceTaskPairs_(existing, incoming) {
  return JSON.stringify(existing.taskPairs || []) === JSON.stringify(incoming.taskPairs || []);
}

function evidenceRecordAtLeastAsNew_(existing, incoming, timestampFields) {
  let oldAt = null;
  let newAt = null;
  (timestampFields || []).some(function(field) {
    oldAt = durableEvidenceTimestampMs_(existing[field]);
    return oldAt !== null;
  });
  (timestampFields || []).some(function(field) {
    newAt = durableEvidenceTimestampMs_(incoming && incoming[field]);
    return newAt !== null;
  });
  // If an older schema/runtime did not emit a usable timestamp, only a
  // byte-identical record is safe.  We must never treat opaque evidence as
  // expired merely because replacement cannot order it.
  return oldAt === null ? JSON.stringify(incoming) === JSON.stringify(existing) :
    newAt !== null && newAt >= oldAt;
}

function assertReservationTablePreserved_(currentTable, replacementTable, label, compatible) {
  Object.keys(currentTable || {}).forEach(function(key) {
    const existing = currentTable[key];
    const incoming = replacementTable && replacementTable[key];
    if (!compatible(existing, incoming)) {
      throw new Error('STATE_DELETION_EVIDENCE_PRESERVATION_REQUIRED: ' + label + '[' + key +
        '] remains an anti-recreate/delete reservation; import/restore must not remove, rebind, or roll back its evidence.');
    }
  });
}

// Import and restore replace a whole state generation.  A first-round
// candidate or a delete-vs-edit conflict reserves the exact task/list pair;
// silently dropping it together with its mapping would let the normal planner
// recreate a possible remote-delete survivor.  These records are therefore
// treated as durable resurrection evidence just like tombstones.  No merge is
// attempted: a replacement must already contain compatible, same-or-newer
// evidence before it may become current.

function assertActiveDeletionEvidencePreserved_(current, replacement) {
  assertHistoricListGuardsPreserved_(current, replacement);
  assertReservationTablePreserved_(
    current && current.pendingTaskDeletions,
    replacement && replacement.pendingTaskDeletions,
    'pendingTaskDeletions',
    function(existing, incoming) {
      return sameEvidenceFields_(existing, incoming,
        ['gId', 'msId', 'missingSide', 'gListId', 'msListId', 'gUpdated', 'msUpdated']) &&
        evidenceRecordAtLeastAsNew_(existing, incoming, ['lastConfirmedAt', 'firstConfirmedAt']);
    }
  );
  assertReservationTablePreserved_(
    current && current.taskDeletionConflicts,
    replacement && replacement.taskDeletionConflicts,
    'taskDeletionConflicts',
    function(existing, incoming) {
      return sameEvidenceFields_(existing, incoming,
        ['msId', 'gListId', 'msListId', 'reason']) &&
        evidenceRecordAtLeastAsNew_(existing, incoming, ['at']);
    }
  );
  assertReservationTablePreserved_(
    current && current.pendingListDeletions,
    replacement && replacement.pendingListDeletions,
    'pendingListDeletions',
    function(existing, incoming) {
      return sameEvidenceFields_(existing, incoming,
        ['key', 'gListId', 'msListId', 'gTitle', 'msTitle', 'missingSide',
          'gFingerprint', 'msFingerprint', 'survivorFingerprint', 'taskFingerprint', 'deletable']) &&
        sameEvidenceTaskPairs_(existing, incoming) &&
        evidenceRecordAtLeastAsNew_(existing, incoming, ['lastConfirmedAt', 'firstConfirmedAt']);
    }
  );
  assertReservationTablePreserved_(
    current && current.listDeletionConflicts,
    replacement && replacement.listDeletionConflicts,
    'listDeletionConflicts',
    function(existing, incoming) {
      return sameEvidenceFields_(existing, incoming,
        ['gListId', 'msListId', 'gTitle', 'msTitle', 'gName', 'msName', 'reason']) &&
        evidenceRecordAtLeastAsNew_(existing, incoming, ['at']);
    }
  );
}

function validateImportedStateLegacy_(state) {
  const objectFields = ['listMap', 'g2m', 'm2g', 'tombstones', 'listFaults', 'health'];
  const optionalObjectFields = ['pendingTaskDeletions', 'deletionJournal', 'taskMoveJournal',
    'taskDeletionConflicts'];
  if (state.schema !== 2 && state.schema !== 3) {
    throw new Error('IMPORT_INVALID_STATE: Only complete schema=2 or schema=3 exports are accepted.');
  }
  assertStrictSchema2StateShape_(state, 'IMPORT_INVALID_STATE');
  assertStrictSchema3StateShape_(state, 'IMPORT_INVALID_STATE');
  objectFields.forEach(function(field) {
    const value = state[field];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('IMPORT_INVALID_STATE: Field ' + field + ' must be an object.');
    }
  });
  optionalObjectFields.forEach(function(field) {
    if (state[field] !== undefined &&
        (!state[field] || typeof state[field] !== 'object' || Array.isArray(state[field]))) {
      throw new Error('IMPORT_INVALID_STATE: Field ' + field + ' must be an object when provided.');
    }
  });
  assertListMapOneToOne_(state, 'IMPORT_INVALID_STATE');
  Object.keys(state.g2m).forEach(function(gTaskId) {
    const rec = state.g2m[gTaskId];
    if (!rec || typeof rec !== 'object' || !rec.msId || !rec.gListId || !rec.msListId) {
      throw new Error('IMPORT_INVALID_STATE: g2m[' + gTaskId + '] is missing a required ID.');
    }
  });
  validateImportedTaskDeletionState_(state);
  if (state.taskCreateBatch !== undefined && state.taskCreateBatch !== null) {
    throw new Error('IMPORT_INVALID_STATE: an active taskCreateBatch cannot be imported without its matching durable progress sidecar. Resolve the batch before exporting or importing state.');
  }
  if (state.schema === 3) validateImportedListDeletionState_(state);
}

function validateImportedTaskDeletionRecord_(field, gTaskId, record, requireRound) {
  const hasStrings = record && typeof record === 'object' && !Array.isArray(record) &&
    record.gId === gTaskId && typeof record.msId === 'string' && !!record.msId &&
    typeof record.gListId === 'string' && !!record.gListId &&
    typeof record.msListId === 'string' && !!record.msListId &&
    ['google', 'microsoft', 'both'].indexOf(record.missingSide) >= 0 &&
    (record.gUpdated === null || typeof record.gUpdated === 'string' || record.gUpdated === undefined) &&
    (record.msUpdated === null || typeof record.msUpdated === 'string' || record.msUpdated === undefined);
  if (!hasStrings) {
    throw new Error('IMPORT_INVALID_STATE: ' + field + '[' + gTaskId + '] has an invalid format or task/list ID.');
  }
  if (requireRound &&
      (!Number.isInteger(record.confirmations) || record.confirmations !== 1 ||
       typeof record.lastRoundId !== 'string' || !record.lastRoundId)) {
    throw new Error('IMPORT_INVALID_STATE: pendingTaskDeletions[' + gTaskId + '] has no valid round.');
  }
}

function validateImportedTaskDeletionState_(state) {
  const pending = state.pendingTaskDeletions || {};
  const journals = state.deletionJournal || {};
  const conflicts = state.taskDeletionConflicts || {};
  Object.keys(pending).forEach(function(gTaskId) {
    const record = pending[gTaskId];
    validateImportedTaskDeletionRecord_('pendingTaskDeletions', gTaskId, record, true);
    const mapping = state.g2m[gTaskId];
    if (!mapping || mapping.msId !== record.msId || mapping.gListId !== record.gListId ||
        mapping.msListId !== record.msListId) {
      throw new Error('IMPORT_INVALID_STATE: pendingTaskDeletions[' + gTaskId + '] is inconsistent with its mapping.');
    }
  });
  Object.keys(journals).forEach(function(gTaskId) {
    const record = journals[gTaskId];
    validateImportedTaskDeletionRecord_('deletionJournal', gTaskId, record, false);
    if (record.phase !== 'prepared' && record.phase !== 'paused') {
      throw new Error('IMPORT_INVALID_STATE: deletionJournal[' + gTaskId + '] has an invalid phase.');
    }
    if (typeof record.preparedAt !== 'string' || !record.preparedAt) {
      throw new Error('IMPORT_INVALID_STATE: deletionJournal[' + gTaskId + '] is missing preparedAt.');
    }
    const mapping = state.g2m[gTaskId];
    if (mapping && (mapping.msId !== record.msId || mapping.gListId !== record.gListId ||
        mapping.msListId !== record.msListId)) {
      throw new Error('IMPORT_INVALID_STATE: deletionJournal[' + gTaskId + '] is inconsistent with its mapping.');
    }
  });
  Object.keys(conflicts).forEach(function(gTaskId) {
    const record = conflicts[gTaskId];
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.msId !== 'string' || !record.msId ||
        typeof record.gListId !== 'string' || !record.gListId ||
        typeof record.msListId !== 'string' || !record.msListId ||
        typeof record.reason !== 'string' || !record.reason ||
        typeof record.at !== 'string' || !record.at) {
      throw new Error('IMPORT_INVALID_STATE: taskDeletionConflicts[' + gTaskId + '] has an invalid format or ID.');
    }
  });
}

function validateImportedListDeletionRecord_(field, key, record, requireRound) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      typeof record.gListId !== 'string' || !record.gListId ||
      typeof record.msListId !== 'string' || !record.msListId ||
      key !== listPairKey_(record.gListId, record.msListId) ||
      ['google', 'microsoft', 'both'].indexOf(record.missingSide) < 0 ||
      typeof record.taskFingerprint !== 'string' || !Array.isArray(record.taskPairs) ||
      record.deletable !== true) {
    throw new Error('IMPORT_INVALID_STATE: ' + field + '[' + key + '] has an invalid format or list ID.');
  }
  if (requireRound && (!Number.isInteger(record.confirmations) || record.confirmations !== 1 ||
      typeof record.lastRoundId !== 'string' || !record.lastRoundId)) {
    throw new Error('IMPORT_INVALID_STATE: pendingListDeletions[' + key + '] has no valid round.');
  }
}

function validateImportedListDeletionState_(state) {
  const fields = ['listPairMeta', 'pendingListDeletions', 'listDeletionJournal',
    'listDeletionConflicts', 'listTombstones', 'listTombstoneNames'];
  fields.forEach(function(field) {
    if (!state[field] || typeof state[field] !== 'object' || Array.isArray(state[field])) {
      throw new Error('IMPORT_INVALID_STATE: Field ' + field + ' must be an object.');
    }
  });
  if (!state.listTombstones.g || typeof state.listTombstones.g !== 'object' || Array.isArray(state.listTombstones.g) ||
      !state.listTombstones.ms || typeof state.listTombstones.ms !== 'object' || Array.isArray(state.listTombstones.ms)) {
    throw new Error('IMPORT_INVALID_STATE: listTombstones must contain g/ms objects.');
  }
  if (!state.listTombstoneNames.g || typeof state.listTombstoneNames.g !== 'object' || Array.isArray(state.listTombstoneNames.g) ||
      !state.listTombstoneNames.ms || typeof state.listTombstoneNames.ms !== 'object' || Array.isArray(state.listTombstoneNames.ms)) {
    throw new Error('IMPORT_INVALID_STATE: listTombstoneNames must contain g/ms objects.');
  }
  Object.keys(state.listPairMeta).forEach(function(key) {
    const meta = state.listPairMeta[key];
    if (!meta || typeof meta !== 'object' || key !== listPairKey_(meta.gListId, meta.msListId) ||
        typeof meta.autoBothLiveProvenAt !== 'string' || !meta.autoBothLiveProvenAt) {
      throw new Error('IMPORT_INVALID_STATE: listPairMeta[' + key + '] has an invalid format.');
    }
  });
  Object.keys(state.pendingListDeletions).forEach(function(key) {
    validateImportedListDeletionRecord_('pendingListDeletions', key, state.pendingListDeletions[key], true);
  });
  Object.keys(state.listDeletionJournal).forEach(function(key) {
    const record = state.listDeletionJournal[key];
    validateImportedListDeletionRecord_('listDeletionJournal', key, record, false);
    if (['prepared', 'paused', 'blocked'].indexOf(record.phase) < 0 ||
        typeof record.preparedAt !== 'string' || !record.preparedAt) {
      throw new Error('IMPORT_INVALID_STATE: listDeletionJournal[' + key + '] has an invalid phase.');
    }
  });
  Object.keys(state.listDeletionConflicts).forEach(function(key) {
    const record = state.listDeletionConflicts[key];
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.reason !== 'string' || !record.reason ||
        typeof record.at !== 'string' || !record.at) {
      throw new Error('IMPORT_INVALID_STATE: listDeletionConflicts[' + key + '] has an invalid format.');
    }
  });
  assertListTombstoneIntegrity_(state, 'IMPORT_INVALID_STATE');
}

function validateLoadedListDeletionState_(state) {
  ensureListDeletionState_(state);
  assertListTombstoneIntegrity_(state, 'STATE_MALFORMED');
  Object.keys(state.listPairMeta).forEach(function(key) {
    const meta = state.listPairMeta[key];
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) ||
        typeof meta.gListId !== 'string' || typeof meta.msListId !== 'string' ||
        key !== listPairKey_(meta.gListId, meta.msListId) ||
        typeof meta.autoBothLiveProvenAt !== 'string' || !meta.autoBothLiveProvenAt) {
      throw new Error('STATE_MALFORMED: listPairMeta[' + key + '] cannot be used safely.');
    }
  });
  Object.keys(state.pendingListDeletions).forEach(function(key) {
    const rec = state.pendingListDeletions[key];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec) ||
        rec.gListId === undefined || rec.msListId === undefined ||
        key !== listPairKey_(rec.gListId, rec.msListId) || rec.confirmations !== 1 ||
        typeof rec.lastRoundId !== 'string' || !rec.lastRoundId ||
        !Array.isArray(rec.taskPairs) || typeof rec.taskFingerprint !== 'string') {
      throw new Error('STATE_MALFORMED: pendingListDeletions[' + key + '] cannot be used safely.');
    }
  });
  Object.keys(state.listDeletionJournal).forEach(function(key) {
    const rec = state.listDeletionJournal[key];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec) ||
        key !== listPairKey_(rec.gListId, rec.msListId) ||
        ['prepared', 'paused', 'blocked'].indexOf(rec.phase) < 0 ||
        typeof rec.preparedAt !== 'string' || !rec.preparedAt || !Array.isArray(rec.taskPairs)) {
      throw new Error('STATE_MALFORMED: listDeletionJournal[' + key + '] cannot be used safely.');
    }
  });
  Object.keys(state.listDeletionConflicts).forEach(function(key) {
    const rec = state.listDeletionConflicts[key];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec) ||
        typeof rec.reason !== 'string' || !rec.reason || typeof rec.at !== 'string' || !rec.at) {
      throw new Error('STATE_MALFORMED: listDeletionConflicts[' + key + '] cannot be used safely.');
    }
  });
}
/* Phase 2A.3 schema-v4 foundation.  The v4 reader is intentionally additive:
 * it delegates the already deployed v2/v3 reader and only admits the frozen
 * subtask namespace described by the contract. */
function cloneStateForValidation_(value) {
  if (Array.isArray(value)) return value.map(cloneStateForValidation_);
  if (value && typeof value === 'object') {
    const copy = {};
    Object.keys(value).forEach(function(key) { copy[key] = cloneStateForValidation_(value[key]); });
    return copy;
  }
  return value;
}

function replaceStateContents_(target, source) {
  Object.keys(target).forEach(function(key) { if (!Object.prototype.hasOwnProperty.call(source, key)) delete target[key]; });
  Object.keys(source).forEach(function(key) {
    if (isStateObject_(target[key]) && isStateObject_(source[key])) replaceStateContents_(target[key], source[key]);
    else target[key] = source[key];
  });
  return target;
}

function isStateObject_(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function assertSubtaskId_(value, label) {
  if (typeof value !== 'string' || !value) {
    throw new Error('STATE_MALFORMED: ' + label + ' must be a non-empty opaque ID; overwrite refused.');
  }
}

const SUBTASK_RECORD_FIELDS_ = [
  'phase', 'gChildId', 'msChecklistId', 'nextMsChecklistId', 'gParentId', 'at', 'preparedAt',
  'lastRoundId', 'attempts', 'correlationId', 'fingerprint', 'reason', 'missingSide',
  'parentMsId', 'parentMsListId', 'intended', 'base', 'field', 'source', 'target', 'desired',
  'missingStreak', 'lastMissingObservationRound', 'firstMissingAt', 'survivorSemanticBaseline',
  'gListId', 'title'
];

function assertSubtaskTable_(table, field, allowRecords) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: subtasks.' + field + ' must be an object; overwrite refused.');
  if (!allowRecords && Object.keys(table).length) {
    throw new Error('STATE_MALFORMED: subtasks.' + field + ' is reserved and must remain empty; overwrite refused.');
  }
  if (!allowRecords) return;
  Object.keys(table).forEach(function(key) {
    assertSubtaskId_(key, 'subtasks.' + field + ' key');
    const record = table[key];
    if (!isStateObject_(record)) throw new Error('STATE_MALFORMED: subtasks.' + field + '[' + key + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(record, SUBTASK_RECORD_FIELDS_, 'subtasks.' + field + '[' + key + ']', 'STATE_MALFORMED');
    ['gChildId', 'msChecklistId', 'gParentId', 'nextMsChecklistId', 'gListId'].forEach(function(idField) {
      if (Object.prototype.hasOwnProperty.call(record, idField)) {
        assertSubtaskId_(record[idField], 'subtasks.' + field + '[' + key + '].' + idField);
      }
    });
  });
}

function assertRelationshipParentTable_(table) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: subtasks.parents must be an object; overwrite refused.');
  const fields = [
    'knowledge', 'lastAttemptEpoch', 'lastAttemptedAt', 'lastObservedRoundId',
    'lastObservedAt', 'observationEpoch'
  ];
  Object.keys(table).forEach(function(key) {
    assertSubtaskId_(key, 'subtasks.parents key');
    const record = table[key];
    if (!isStateObject_(record)) throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(record, fields, 'subtasks.parents[' + key + ']', 'STATE_MALFORMED');
    if (Object.keys(record).length !== fields.length) {
      throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '] has missing fields; overwrite refused.');
    }
    if (['unknown', 'empty', 'present'].indexOf(record.knowledge) < 0) {
      throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '].knowledge is invalid; overwrite refused.');
    }
    if (!Number.isInteger(record.lastAttemptEpoch) || record.lastAttemptEpoch < 0 ||
        !Number.isInteger(record.observationEpoch) || record.observationEpoch < 0) {
      throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '] epochs are invalid; overwrite refused.');
    }
    ['lastAttemptedAt', 'lastObservedAt'].forEach(function(field) {
      const value = record[field];
      if (value !== null && (typeof value !== 'number' || !isFinite(value) || value < 0)) {
        throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '].' + field + ' is invalid; overwrite refused.');
      }
    });
    ['lastObservedRoundId'].forEach(function(field) {
      const value = record[field];
      if (value !== null && (typeof value !== 'string' || !value)) {
        throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '].' + field + ' is invalid; overwrite refused.');
      }
    });
    if (record.knowledge === 'unknown') {
      if (record.lastObservedRoundId !== null || record.lastObservedAt !== null || record.observationEpoch !== 0) {
        throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '] unknown knowledge has observation evidence; overwrite refused.');
      }
    } else if (record.lastObservedRoundId === null || record.lastObservedAt === null) {
      throw new Error('STATE_MALFORMED: subtasks.parents[' + key + '] observed knowledge lacks observation evidence; overwrite refused.');
    }
  });
}

function assertSubtaskTombstoneTable_(tombstones) {
  if (!isStateObject_(tombstones)) throw new Error('STATE_MALFORMED: subtasks.tombstones must be an object; overwrite refused.');
  assertKnownObjectKeys_(tombstones, ['g', 'ms'], 'subtasks.tombstones', 'STATE_MALFORMED');
  ['g', 'ms'].forEach(function(side) {
    const table = tombstones[side];
    if (!isStateObject_(table)) {
      throw new Error('STATE_MALFORMED: subtasks.tombstones.' + side + ' must be an object; overwrite refused.');
    }
    Object.keys(table).forEach(function(key) {
      assertSubtaskId_(key, 'subtasks.tombstones.' + side + ' key');
      const record = table[key];
      if (!isStateObject_(record)) {
        throw new Error('STATE_MALFORMED: subtasks.tombstones.' + side + '[' + key + '] must be an object; overwrite refused.');
      }
      assertKnownObjectKeys_(record, ['at', 'source'], 'subtasks.tombstones.' + side + '[' + key + ']', 'STATE_MALFORMED');
      if (!Number.isFinite(Number(record.at)) || Number(record.at) < 0) {
        throw new Error('STATE_MALFORMED: subtasks.tombstones.' + side + '[' + key + '].at is invalid; overwrite refused.');
      }
      if (typeof record.source !== 'string' || !record.source || record.source.length > 64) {
        throw new Error('STATE_MALFORMED: subtasks.tombstones.' + side + '[' + key + '].source is invalid; overwrite refused.');
      }
    });
  });
}

function assertSubtaskOwnershipRecordShapes_(subtasks) {
  const contracts = {
    createJournal: {
      fields: ['phase', 'gChildId', 'msChecklistId', 'gParentId', 'parentMsId', 'parentMsListId', 'intended', 'at', 'base', 'field', 'source', 'target', 'desired'],
      phases: ['PREPARED', 'REMOTE_CREATED', 'UNCERTAIN'],
      required: ['gParentId'],
      requireOwnedSide: true
    },
    deletionJournal: {
      fields: ['phase', 'gChildId', 'msChecklistId', 'gParentId', 'parentMsId', 'parentMsListId',
        'missingSide', 'at', 'preparedAt'],
      phases: ['PREPARED', 'REMOTE_DELETED', 'UNCERTAIN'],
      required: ['gChildId', 'msChecklistId', 'gParentId']
    },
    pendingDeletions: {
      fields: ['gChildId', 'msChecklistId', 'gParentId', 'parentMsId', 'parentMsListId',
        'missingSide', 'missingStreak', 'lastMissingObservationRound', 'firstMissingAt',
        'survivorSemanticBaseline'],
      required: ['gChildId', 'msChecklistId', 'gParentId', 'missingSide']
    },
    moveJournal: {
      fields: ['phase', 'gChildId', 'msChecklistId', 'nextMsChecklistId', 'gParentId', 'title'],
      phases: ['PREPARED', 'REMOTE_CREATED', 'REBIND_PERSISTED', 'OLD_DELETE_PENDING', 'UNCERTAIN'],
      required: ['gChildId', 'msChecklistId', 'gParentId']
    },
    conflicts: {
      fields: ['gChildId', 'msChecklistId', 'gParentId', 'reason'],
      required: [],
      requireOwnedSide: true
    },
  };
  Object.keys(contracts).forEach(function(tableName) {
    const contract = contracts[tableName];
    Object.keys(subtasks[tableName]).forEach(function(key) {
      const record = subtasks[tableName][key];
      assertKnownObjectKeys_(record, contract.fields,
        'subtasks.' + tableName + '[' + key + ']', 'STATE_MALFORMED');
      contract.required.forEach(function(field) {
        assertSubtaskId_(record[field], 'subtasks.' + tableName + '[' + key + '].' + field);
      });
      if (contract.requireOwnedSide && !record.gChildId && !record.msChecklistId) {
        throw new Error('STATE_MALFORMED: subtasks.' + tableName + '[' + key +
          '] must identify at least one owned provider object; overwrite refused.');
      }
      if (contract.phases && contract.phases.indexOf(record.phase) < 0) {
        throw new Error('STATE_MALFORMED: subtasks.' + tableName + '[' + key +
          '] has an unknown or terminal phase; overwrite refused.');
      }
      if (Object.prototype.hasOwnProperty.call(record, 'reason') &&
          (typeof record.reason !== 'string' || !record.reason || record.reason.length > 128)) {
        throw new Error('STATE_MALFORMED: subtasks.' + tableName + '[' + key +
          '].reason must be a bounded non-empty code; overwrite refused.');
      }
      if (tableName === 'pendingDeletions') {
        if (['GOOGLE', 'MICROSOFT', 'BOTH'].indexOf(record.missingSide) < 0) {
          throw new Error('STATE_MALFORMED: subtasks.pendingDeletions[' + key +
            '].missingSide is invalid; overwrite refused.');
        }
        if (!Number.isInteger(Number(record.missingStreak)) || Number(record.missingStreak) < 1) {
          throw new Error('STATE_MALFORMED: subtasks.pendingDeletions[' + key +
            '].missingStreak is invalid; overwrite refused.');
        }
        if (typeof record.lastMissingObservationRound !== 'string' || !record.lastMissingObservationRound) {
          throw new Error('STATE_MALFORMED: subtasks.pendingDeletions[' + key +
            '].lastMissingObservationRound is invalid; overwrite refused.');
        }
        if (typeof record.survivorSemanticBaseline !== 'string') {
          throw new Error('STATE_MALFORMED: subtasks.pendingDeletions[' + key +
            '].survivorSemanticBaseline is invalid; overwrite refused.');
        }
      }
    });
  });
}

function assertOrdinaryFingerprint_(fp, label) {
  if (fp === undefined) return;
  if (!isStateObject_(fp)) throw new Error('STATE_MALFORMED: ' + label + '.fp must be an object; overwrite refused.');
  // importanceFp / categoriesFp are independent three-way
  // fingerprints (null = unknown baseline, never "normal"/[]).  They are
  // bookkept in the same rec.fp object but NEVER enter ORDINARY_SHARED_FIELDS_,
  // so they cannot produce field conflicts or change the legacy merge chain.
  assertKnownObjectKeys_(fp, ['v', 'title', 'notes', 'completed', 'due', 'importanceFp', 'categoriesFp'], label + '.fp', 'STATE_MALFORMED');
  if (fp.v !== 1) throw new Error('STATE_MALFORMED: ' + label + '.fp.v is invalid; overwrite refused.');
  ['title', 'notes', 'completed', 'due', 'importanceFp', 'categoriesFp'].forEach(function(field) {
    if (fp[field] === undefined) return;
    if (fp[field] !== null && (typeof fp[field] !== 'string' || !/^[0-9a-f]{32}$/.test(fp[field]))) {
      throw new Error('STATE_MALFORMED: ' + label + '.fp.' + field + ' is invalid; overwrite refused.');
    }
  });
}

function validTimeBridgeJournalStage_(stage) {
  return ['INTENT_PERSISTED', 'MS_PATCHED', 'MS_VERIFIED', 'GOOGLE_PATCHED', 'GOOGLE_VERIFIED', 'COMMITTED'].indexOf(stage) >= 0;
}

function assertTimeBridgeMappingRem_(rem, label) {
  if (rem === undefined || rem === null) return;
  label = label || 'rem';
  if (!isStateObject_(rem)) throw new Error('STATE_MALFORMED: ' + label + ' must be an object; overwrite refused.');
  // The runtime writes ['e','eFp'] (Calendar projection) and ['msAt'] (the UTC
  // echo of the reminder instant last rendered on Microsoft, which tells a
  // project time-zone / DST offset shift apart from a genuine user edit).
  // The v0.7.5 ownership keys (ms / hasTime / markerOrphaned) stay accepted on
  // the load path so an upgrading installation can rebuild rec.td and drop them.
  // lastRenderedBadge is the exact string this engine last rendered
  // at the tail of the user notes; it is compared with === before stripping, so
  // it must round-trip byte-for-byte (VS16 and surrogate pairs included).
  // collisionQuarantined is set by calendar-intake when a
  // foreign/all-day event collision halts the pair's Calendar projection; the
  // renderer honours the halt for as long as the flag is set.
  assertKnownObjectKeys_(rem, ['e', 'eFp', 'ms', 'msAt', 'hasTime', 'markerOrphaned', 'collisionQuarantined', 'lastRenderedBadge'], label, 'STATE_MALFORMED');
  if (rem.e !== undefined && rem.e !== null && (typeof rem.e !== 'string' || !/^[0-9a-f]{32}$/.test(rem.e))) {
    throw new Error('STATE_MALFORMED: ' + label + '.e is invalid; overwrite refused.');
  }
  if (rem.eFp !== undefined && rem.eFp !== null && (typeof rem.eFp !== 'string' || !/^[0-9a-f]{32,64}$/.test(rem.eFp))) {
    throw new Error('STATE_MALFORMED: ' + label + '.eFp is invalid; overwrite refused.');
  }
  if (rem.ms !== undefined && rem.ms !== null && typeof rem.ms !== 'boolean') {
    throw new Error('STATE_MALFORMED: ' + label + '.ms must be boolean or null/undefined; overwrite refused.');
  }
  if (rem.msAt !== undefined && rem.msAt !== null && (typeof rem.msAt !== 'string' || isNaN(Date.parse(rem.msAt)))) {
    throw new Error('STATE_MALFORMED: ' + label + '.msAt is invalid; overwrite refused.');
  }
  if (rem.hasTime !== undefined && rem.hasTime !== null && typeof rem.hasTime !== 'boolean') {
    throw new Error('STATE_MALFORMED: ' + label + '.hasTime must be boolean or null/undefined; overwrite refused.');
  }
  if (rem.markerOrphaned !== undefined && rem.markerOrphaned !== null && typeof rem.markerOrphaned !== 'boolean') {
    throw new Error('STATE_MALFORMED: ' + label + '.markerOrphaned must be boolean or null/undefined; overwrite refused.');
  }
  if (rem.collisionQuarantined !== undefined && rem.collisionQuarantined !== null && typeof rem.collisionQuarantined !== 'boolean') {
    throw new Error('STATE_MALFORMED: ' + label + '.collisionQuarantined must be boolean or null/undefined; overwrite refused.');
  }
  // The badge is an opaque exact-match string.  No shape or
  // character restriction is applied: it must be able to carry a VS16 selector
  // (\uFE0F) and astral/surrogate-pair clock glyphs without being rejected.
  if (rem.lastRenderedBadge !== undefined && rem.lastRenderedBadge !== null &&
      typeof rem.lastRenderedBadge !== 'string') {
    throw new Error('STATE_MALFORMED: ' + label + '.lastRenderedBadge must be a string or null/undefined; overwrite refused.');
  }
}

// v0.8.0 canonical time record: wall-clock only (no instant, no time zone).
// The contract: {date, time} is the HH:mm wall clock of the CURRENTLY effective
// sync time zone on that date.  When the project zone or its DST offset changes,
// rec.td is authoritative and unchanged; the renderer repaints the remote UTC
// instant from it, guarded by rem.msAt (see timeBridgeMsReminderEchoMatches_).
// `retry` carries the per-renderer R-4 ladder state (ms / splice / cal).
function assertTimeBridgeTd_(td, label) {
  if (td === undefined || td === null) return;
  if (!isStateObject_(td)) throw new Error('STATE_MALFORMED: ' + label + ' must be an object; overwrite refused.');
  assertKnownObjectKeys_(td, ['date', 'time', 'v', 'retry', 'clear'], label, 'STATE_MALFORMED');
  if (typeof td.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(td.date)) {
    throw new Error('STATE_MALFORMED: ' + label + '.date is invalid; overwrite refused.');
  }
  if (td.time !== null && (typeof td.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(td.time))) {
    throw new Error('STATE_MALFORMED: ' + label + '.time must be HH:mm or null; overwrite refused.');
  }
  if (td.v !== 1) throw new Error('STATE_MALFORMED: ' + label + '.v is invalid; overwrite refused.');
  if (td.clear !== undefined && td.clear !== null && typeof td.clear !== 'boolean') {
    throw new Error('STATE_MALFORMED: ' + label + '.clear must be boolean or null/undefined; overwrite refused.');
  }
  if (td.retry === undefined) return;
  if (!isStateObject_(td.retry)) throw new Error('STATE_MALFORMED: ' + label + '.retry must be an object; overwrite refused.');
  assertKnownObjectKeys_(td.retry, ['ms', 'splice', 'cal'], label + '.retry', 'STATE_MALFORMED');
  ['ms', 'splice', 'cal'].forEach(function(name) {
    const row = td.retry[name];
    if (row === undefined) return;
    const rowLabel = label + '.retry.' + name;
    if (!isStateObject_(row)) throw new Error('STATE_MALFORMED: ' + rowLabel + ' must be an object; overwrite refused.');
    assertKnownObjectKeys_(row, ['fails', 'lastFailAt', 'quarantined'], rowLabel, 'STATE_MALFORMED');
    if (!Number.isInteger(row.fails) || row.fails < 0) {
      throw new Error('STATE_MALFORMED: ' + rowLabel + '.fails is invalid; overwrite refused.');
    }
    if (row.lastFailAt !== undefined && row.lastFailAt !== null &&
        (typeof row.lastFailAt !== 'string' || isNaN(Date.parse(row.lastFailAt)))) {
      throw new Error('STATE_MALFORMED: ' + rowLabel + '.lastFailAt is invalid; overwrite refused.');
    }
    if (row.quarantined !== undefined && row.quarantined !== null && typeof row.quarantined !== 'boolean') {
      throw new Error('STATE_MALFORMED: ' + rowLabel + '.quarantined must be boolean or null/undefined; overwrite refused.');
    }
  });
}

function assertCalendarProjection_(value) {
  if (value === undefined || value === null) return;
  if (!isStateObject_(value)) throw new Error('STATE_MALFORMED: calendarProjection must be an object; overwrite refused.');
  assertKnownObjectKeys_(value, ['calendarId', 'v'], 'calendarProjection', 'STATE_MALFORMED');
  if (typeof value.calendarId !== 'string' || !value.calendarId) {
    throw new Error('STATE_MALFORMED: calendarProjection.calendarId is invalid; overwrite refused.');
  }
  if (value.v !== 1) throw new Error('STATE_MALFORMED: calendarProjection.v is invalid; overwrite refused.');
}

function assertTimeBridgeJournal_(journal, label, opts) {
  if (!journal) return;
  label = label || 'timeBridgeJournal';
  if (!isStateObject_(journal)) throw new Error('STATE_MALFORMED: ' + label + ' must be an object; overwrite refused.');
  // Dead-letter entries are journals plus failedAt/reason.  v0.7.5 validated the
  // dead-letter entry with the plain journal whitelist, so a state that had ever
  // produced a dead-letter entry failed its own load with STATE_MALFORMED (never
  // exercised, because no release had written one).  v0.8.0 keeps the tables
  // only for the tolerant load path and clears them on the first round.
  const allowedJournalKeys = ['opId', 'pairId', 'stage', 'intent', 'googleEtag', 'msEtag', 'retryCount'];
  if (opts && opts.deadLetter) allowedJournalKeys.push('failedAt', 'reason');
  assertKnownObjectKeys_(journal, allowedJournalKeys, label, 'STATE_MALFORMED');
  if (typeof journal.opId !== 'string' || !journal.opId) throw new Error('STATE_MALFORMED: ' + label + '.opId is invalid; overwrite refused.');
  if (typeof journal.pairId !== 'string' || !journal.pairId) throw new Error('STATE_MALFORMED: ' + label + '.pairId is invalid; overwrite refused.');
  if (!validTimeBridgeJournalStage_(journal.stage)) throw new Error('STATE_MALFORMED: ' + label + '.stage is invalid; overwrite refused.');
  if (!Number.isInteger(journal.retryCount) || journal.retryCount < 0) throw new Error('STATE_MALFORMED: ' + label + '.retryCount is invalid; overwrite refused.');
  if (!isStateObject_(journal.intent)) throw new Error('STATE_MALFORMED: ' + label + '.intent must be an object; overwrite refused.');
  assertKnownObjectKeys_(journal.intent, ['duePayload', 'reminderPayload', 'targetInstantMs', 'fallbackInstantMs', 'acquireOwnership', 'releaseOwnership', 'exactMarkerLine', 'clearHasTime'], label + '.intent', 'STATE_MALFORMED');
  // duePayload may be null for NONE intent (clear-time, no MS patch).
  if (journal.intent.duePayload !== null) {
    if (!isStateObject_(journal.intent.duePayload) || typeof journal.intent.duePayload.dateTime !== 'string' || typeof journal.intent.duePayload.timeZone !== 'string') {
      throw new Error('STATE_MALFORMED: ' + label + '.intent.duePayload is invalid; overwrite refused.');
    }
  }
  if (journal.intent.reminderPayload !== undefined && journal.intent.reminderPayload !== null) {
    // reminderPayload may omit dateTime/timeZone when isReminderOn is false (WO-1 past-date release).
    if (!isStateObject_(journal.intent.reminderPayload) || typeof journal.intent.reminderPayload.isReminderOn !== 'boolean') {
      throw new Error('STATE_MALFORMED: ' + label + '.intent.reminderPayload is invalid; overwrite refused.');
    }
    if (journal.intent.reminderPayload.isReminderOn) {
      if (typeof journal.intent.reminderPayload.dateTime !== 'string' || typeof journal.intent.reminderPayload.timeZone !== 'string') {
        throw new Error('STATE_MALFORMED: ' + label + '.intent.reminderPayload is invalid (isReminderOn=true requires dateTime/timeZone); overwrite refused.');
      }
    }
  }
  // targetInstantMs may be null for NONE intent.
  if (journal.intent.targetInstantMs !== null && !Number.isFinite(journal.intent.targetInstantMs)) throw new Error('STATE_MALFORMED: ' + label + '.intent.targetInstantMs is invalid; overwrite refused.');
  if (journal.intent.fallbackInstantMs !== undefined && journal.intent.fallbackInstantMs !== null && !Number.isFinite(journal.intent.fallbackInstantMs)) {
    throw new Error('STATE_MALFORMED: ' + label + '.intent.fallbackInstantMs is invalid; overwrite refused.');
  }
  if (typeof journal.intent.acquireOwnership !== 'boolean') throw new Error('STATE_MALFORMED: ' + label + '.intent.acquireOwnership must be boolean; overwrite refused.');
  if (journal.intent.releaseOwnership !== undefined && journal.intent.releaseOwnership !== null && typeof journal.intent.releaseOwnership !== 'boolean') {
    throw new Error('STATE_MALFORMED: ' + label + '.intent.releaseOwnership must be boolean; overwrite refused.');
  }
}

function assertTimeBridgeDeadLetterJournal_(list) {
  if (!list) return;
  if (!Array.isArray(list)) throw new Error('STATE_MALFORMED: deadLetterJournal must be an array; overwrite refused.');
  list.forEach(function(entry, idx) {
    assertTimeBridgeJournal_(entry, 'deadLetterJournal[' + idx + ']', { deadLetter: true });
    if (typeof entry.failedAt !== 'string' || typeof entry.reason !== 'string') {
      throw new Error('STATE_MALFORMED: deadLetterJournal[' + idx + '] must have failedAt and reason strings; overwrite refused.');
    }
  });
}

function assertPendingEventDeletionsTable_(list) {
  if (!list) return;
  if (!Array.isArray(list)) throw new Error('STATE_MALFORMED: pendingEventDeletions must be an array; overwrite refused.');
  list.forEach(function(entry, idx) {
    if (!isStateObject_(entry)) throw new Error('STATE_MALFORMED: pendingEventDeletions[' + idx + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(entry, ['eventId', 'calendarId', 'requestedAt'], 'pendingEventDeletions[' + idx + ']', 'STATE_MALFORMED');
    if (typeof entry.eventId !== 'string' || !/^[0-9a-f]{32}$/.test(entry.eventId)) {
      throw new Error('STATE_MALFORMED: pendingEventDeletions[' + idx + '].eventId is invalid; overwrite refused.');
    }
    if (typeof entry.calendarId !== 'string' || !entry.calendarId) {
      throw new Error('STATE_MALFORMED: pendingEventDeletions[' + idx + '].calendarId is invalid; overwrite refused.');
    }
  });
}

function assertDeadLetterEventDeletionsTable_(list) {
  if (!list) return;
  if (!Array.isArray(list)) throw new Error('STATE_MALFORMED: deadLetterEventDeletions must be an array; overwrite refused.');
  list.forEach(function(entry, idx) {
    if (!isStateObject_(entry)) throw new Error('STATE_MALFORMED: deadLetterEventDeletions[' + idx + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(entry, ['eventId', 'calendarId', 'reason'], 'deadLetterEventDeletions[' + idx + ']', 'STATE_MALFORMED');
    if (typeof entry.eventId !== 'string' || !/^[0-9a-f]{32}$/.test(entry.eventId)) {
      throw new Error('STATE_MALFORMED: deadLetterEventDeletions[' + idx + '].eventId is invalid; overwrite refused.');
    }
    if (typeof entry.calendarId !== 'string' || !entry.calendarId) {
      throw new Error('STATE_MALFORMED: deadLetterEventDeletions[' + idx + '].calendarId is invalid; overwrite refused.');
    }
  });
}

function assertResourceJournalEntries_(journal, pathLabel) {
  if (journal === undefined) return;
  const label = pathLabel + '.journal';
  if (!Array.isArray(journal) || journal.length > RESOURCE_JOURNAL_MAX_) {
    throw new Error('STATE_MALFORMED: ' + label + ' must be an array no longer than RESOURCE_JOURNAL_MAX_; overwrite refused.');
  }
  journal.forEach(function(entry, index) {
    const entryLabel = label + '[' + index + ']';
    if (!isStateObject_(entry)) {
      throw new Error('STATE_MALFORMED: ' + entryLabel + ' must be an object; overwrite refused.');
    }
    assertKnownObjectKeys_(entry, ['side', 'blockFp', 'at', 'result'], entryLabel, 'STATE_MALFORMED');
    if (['google', 'microsoft'].indexOf(entry.side) < 0) {
      throw new Error('STATE_MALFORMED: ' + entryLabel + '.side is invalid; overwrite refused.');
    }
    if (typeof entry.blockFp !== 'string' || !/^[0-9a-f]{32}$/.test(entry.blockFp)) {
      throw new Error('STATE_MALFORMED: ' + entryLabel + '.blockFp is invalid; overwrite refused.');
    }
    if (!Number.isInteger(entry.at) || entry.at < 0) {
      throw new Error('STATE_MALFORMED: ' + entryLabel + '.at is invalid; overwrite refused.');
    }
    if (['WRITTEN', 'CONFIRMED', 'ABANDONED'].indexOf(entry.result) < 0) {
      throw new Error('STATE_MALFORMED: ' + entryLabel + '.result is invalid; overwrite refused.');
    }
  });
}

function assertOrdinaryMappingExtras_(state) {
  Object.keys((state && state.g2m) || {}).forEach(function(gId) {
    const rec = state.g2m[gId];
    if (!rec || typeof rec !== 'object') return;
    assertKnownObjectKeys_(rec, ['msId', 'gListId', 'msListId', 'gUpdated', 'msUpdated', 'fp', 'res', 'fc', 'rem', 'td', 'recCode', 'rst', 'nfp'],
      'g2m[' + gId + ']', 'STATE_MALFORMED');
    assertOrdinaryFingerprint_(rec.fp, 'g2m[' + gId + ']');
    if (rec.nfp !== undefined) {
      // Notes Diff3 baseline fingerprint (32-hex, same digest domain as the
      // field fingerprints).  Absent = no mergeable baseline recorded; the
      // merge gate falls back to the whole-column conflict path.
      if (typeof rec.nfp !== 'string' || !/^[0-9a-f]{32}$/.test(rec.nfp)) {
        throw new Error('STATE_MALFORMED: g2m[' + gId + '].nfp is invalid; overwrite refused.');
      }
    }
    if (rec.rst !== undefined) {
      // Rec-stamp backfill window: remaining rounds, positive integer only.
      // Null is refused (unlike recCode): the engine never writes null and
      // the sweep treats null as "no window", so a persisted null would be
      // meaningless junk.
      if (typeof rec.rst !== 'number' || !Number.isInteger(rec.rst) || rec.rst < 1) {
        throw new Error('STATE_MALFORMED: g2m[' + gId + '].rst is invalid; overwrite refused.');
      }
    }
    if (rec.recCode !== undefined && rec.recCode !== null) {
      // Identity captured from the [TTS-REC] notes marker; always upper-case.
      if (typeof rec.recCode !== 'string' || !/^[0-9A-F]{6}$/.test(rec.recCode)) {
        throw new Error('STATE_MALFORMED: g2m[' + gId + '].recCode is invalid; overwrite refused.');
      }
    }
    if (rec.res !== undefined) {
      if (!isStateObject_(rec.res)) throw new Error('STATE_MALFORMED: g2m[' + gId + '].res must be an object; overwrite refused.');
      assertKnownObjectKeys_(rec.res, ['gBlockFp', 'msBlockFp', 'gBlockIntentFp', 'msBlockIntentFp', 'journal'],
        'g2m[' + gId + '].res', 'STATE_MALFORMED');
      assertResourceJournalEntries_(rec.res.journal, 'g2m[' + gId + '].res');
      ['gBlockFp', 'msBlockFp', 'gBlockIntentFp', 'msBlockIntentFp'].forEach(function(field) {
        if (rec.res[field] === undefined || rec.res[field] === null) return;
        if (typeof rec.res[field] !== 'string' || !/^[0-9a-f]{32}$/.test(rec.res[field])) {
          throw new Error('STATE_MALFORMED: g2m[' + gId + '].res.' + field + ' is invalid; overwrite refused.');
        }
      });
    }
    if (rec.fc !== undefined) {
      if (!isStateObject_(rec.fc)) throw new Error('STATE_MALFORMED: g2m[' + gId + '].fc must be an object; overwrite refused.');
      Object.keys(rec.fc).forEach(function(field) {
        if (['title', 'notes', 'completed', 'due'].indexOf(field) < 0) {
          throw new Error('STATE_MALFORMED: g2m[' + gId + '].fc has unknown field ' + field + '; overwrite refused.');
        }
        const row = rec.fc[field];
        if (!isStateObject_(row)) throw new Error('STATE_MALFORMED: g2m[' + gId + '].fc.' + field + ' must be an object; overwrite refused.');
        assertKnownObjectKeys_(row, ['kind'], 'g2m[' + gId + '].fc.' + field, 'STATE_MALFORMED');
        if (row.kind !== 'TRUE_FIELD_CONFLICT' && row.kind !== 'BOOTSTRAP_CONFLICT') {
          throw new Error('STATE_MALFORMED: g2m[' + gId + '].fc.' + field + '.kind is invalid; overwrite refused.');
        }
      });
    }
    if (rec.rem !== undefined) {
      assertTimeBridgeMappingRem_(rec.rem, 'g2m[' + gId + '].rem');
    }
    if (rec.td !== undefined) {
      assertTimeBridgeTd_(rec.td, 'g2m[' + gId + '].td');
    }
  });
}

// Bootstrap gate table (schema 4, additive).  'pending' = cold start not yet
// evaluated, 'awaitingConfirmation' = adoption ran and one-sided creates are
// held for an explicit web-wizard confirmation, 'done' = gate released.
function assertBootstrapState_(bootstrap) {
  if (!isStateObject_(bootstrap)) throw new Error('STATE_MALFORMED: bootstrap must be an object; overwrite refused.');
  assertKnownObjectKeys_(bootstrap, ['status', 'plan', 'adoptedCount', 'confirmedAt'], 'bootstrap', 'STATE_MALFORMED');
  if (['pending', 'awaitingConfirmation', 'done'].indexOf(bootstrap.status) < 0) {
    throw new Error('STATE_MALFORMED: bootstrap.status is invalid; overwrite refused.');
  }
  if (bootstrap.plan !== null && !isStateObject_(bootstrap.plan)) {
    throw new Error('STATE_MALFORMED: bootstrap.plan must be an object or null; overwrite refused.');
  }
  if (!Number.isInteger(bootstrap.adoptedCount) || bootstrap.adoptedCount < 0) {
    throw new Error('STATE_MALFORMED: bootstrap.adoptedCount must be a non-negative integer; overwrite refused.');
  }
  if (bootstrap.confirmedAt !== null && typeof bootstrap.confirmedAt !== 'string') {
    throw new Error('STATE_MALFORMED: bootstrap.confirmedAt must be a string or null; overwrite refused.');
  }
}

function assertRecurrenceAdvancementState_(table) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: recurrenceAdvancement must be an object; overwrite refused.');
  assertKnownObjectKeys_(table, ['waits', 'conflicts'], 'recurrenceAdvancement', 'STATE_MALFORMED');
  const isoOrNull = function(v, label) {
    if (v === null) return;
    if (typeof v !== 'string' || isNaN(Date.parse(v))) {
      throw new Error('STATE_MALFORMED: ' + label + ' must be an ISO string or null; overwrite refused.');
    }
  };
  Object.keys(table.waits || {}).forEach(function(gId) {
    const w = table.waits[gId];
    if (!isStateObject_(w)) throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(w, ['phase', 'reason', 'openedAt', 'lastRoundId', 'roundsWaited', 'expectedDue', 'pendingBind', 'closedAt'],
      'recurrenceAdvancement.waits[' + gId + ']', 'STATE_MALFORMED');
    if (['WAIT_EVIDENCE', 'WAIT_PERSIST_CONFIRM', 'CLOSED'].indexOf(w.phase) < 0) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '].phase is invalid; overwrite refused.');
    }
    if (typeof w.reason !== 'string' || !w.reason) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '].reason is invalid; overwrite refused.');
    }
    isoOrNull(w.openedAt, 'recurrenceAdvancement.waits[' + gId + '].openedAt');
    if (w.lastRoundId !== null && typeof w.lastRoundId !== 'string') {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '].lastRoundId must be a string or null; overwrite refused.');
    }
    if (!Number.isInteger(w.roundsWaited) || w.roundsWaited < 0) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '].roundsWaited must be a non-negative integer; overwrite refused.');
    }
    if (w.expectedDue !== null && (typeof w.expectedDue !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.expectedDue))) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '].expectedDue must be YYYY-MM-DD or null; overwrite refused.');
    }
    if (w.pendingBind !== null && (!isStateObject_(w.pendingBind) || typeof w.pendingBind.msId !== 'string' || !w.pendingBind.msId)) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.waits[' + gId + '].pendingBind must be {msId} or null; overwrite refused.');
    }
    isoOrNull(w.closedAt, 'recurrenceAdvancement.waits[' + gId + '].closedAt');
  });
  Object.keys(table.conflicts || {}).forEach(function(gId) {
    const c = table.conflicts[gId];
    if (!isStateObject_(c)) throw new Error('STATE_MALFORMED: recurrenceAdvancement.conflicts[' + gId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(c, ['at', 'kind', 'reason', 'roundsWaited', 'candidateCount', 'msId', 'gListId', 'msListId'],
      'recurrenceAdvancement.conflicts[' + gId + ']', 'STATE_MALFORMED');
    if (['RECURRENCE_ADVANCE_TIMEOUT', 'RECURRENCE_ADVANCE_AMBIGUOUS'].indexOf(c.kind) < 0) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.conflicts[' + gId + '].kind is invalid; overwrite refused.');
    }
    isoOrNull(c.at, 'recurrenceAdvancement.conflicts[' + gId + '].at');
    if (typeof c.reason !== 'string' || !c.reason) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.conflicts[' + gId + '].reason is invalid; overwrite refused.');
    }
    if (c.roundsWaited !== undefined && (!Number.isInteger(c.roundsWaited) || c.roundsWaited < 0)) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.conflicts[' + gId + '].roundsWaited must be a non-negative integer; overwrite refused.');
    }
    if (c.candidateCount !== undefined && (!Number.isInteger(c.candidateCount) || c.candidateCount < 0)) {
      throw new Error('STATE_MALFORMED: recurrenceAdvancement.conflicts[' + gId + '].candidateCount must be a non-negative integer; overwrite refused.');
    }
    ['msId', 'gListId', 'msListId'].forEach(function(k) {
      if (typeof c[k] !== 'string' || !c[k]) {
        throw new Error('STATE_MALFORMED: recurrenceAdvancement.conflicts[' + gId + '].' + k + ' is invalid; overwrite refused.');
      }
    });
  });
}

function assertStrictSchema4StateShape_(state) {
  if (!state || state.schema !== 4) return;
  const allowedTopLevel = [
    'schema', 'listMap', 'g2m', 'm2g', 'subtasks', 'tombstones', 'pendingTaskDeletions',
    'deletionJournal', 'taskMoveJournal', 'taskCreateBatch', 'taskDeletionConflicts',
    'listPairMeta', 'pendingListDeletions', 'listDeletionJournal', 'listDeletionConflicts',
    'listTombstones', 'listTombstoneNames', 'listFaults', 'health', 'updatedAt'
  ];
  // Absence terminal-state tables (W2/W3) and Time Bridge state tables (Spec v2.4) are optional.
  const schema4OptionalTopLevel = [
    'retiredPairs', 'absenceHolds', 'listCreateGuards', 'mutationJournal', 'resourceObservationCursor',
    'resourceJournalConvergedRounds', 'retentionPurgeWatermarkMs',
    'timeBridgeJournal', 'deadLetterJournal', 'pendingEventDeletions', 'deadLetterEventDeletions',
    'calendarProjection', 'bootstrap', 'recurrenceAdvancement', 'cadence'
  ];
  assertKnownObjectKeys_(state, allowedTopLevel.concat(schema4OptionalTopLevel), 'schema=4 state', 'STATE_MALFORMED');
  allowedTopLevel.forEach(function(field) {
    if (!Object.prototype.hasOwnProperty.call(state, field)) {
      throw new Error('STATE_MALFORMED: schema=4 missing ' + field + '; overwrite refused.');
    }
  });
  if (state.resourceObservationCursor !== undefined &&
      (!Number.isInteger(state.resourceObservationCursor) || state.resourceObservationCursor < 0)) {
    throw new Error('STATE_MALFORMED: resourceObservationCursor must be a non-negative integer; overwrite refused.');
  }
  if (state.resourceJournalConvergedRounds !== undefined &&
      (!Number.isInteger(state.resourceJournalConvergedRounds) || state.resourceJournalConvergedRounds < 0)) {
    throw new Error('STATE_MALFORMED: resourceJournalConvergedRounds must be a non-negative integer; overwrite refused.');
  }
  if (state.retentionPurgeWatermarkMs !== undefined &&
      (!Number.isFinite(state.retentionPurgeWatermarkMs) || state.retentionPurgeWatermarkMs < 0)) {
    throw new Error('STATE_MALFORMED: retentionPurgeWatermarkMs must be a non-negative finite number; overwrite refused.');
  }
  if (state.retiredPairs) assertRetiredPairsTable_(state.retiredPairs);
  if (state.absenceHolds) assertAbsenceHoldsTable_(state.absenceHolds);
  if (state.listCreateGuards) assertListCreateGuardsTable_(state.listCreateGuards);
  if (state.mutationJournal) assertMutationJournalTable_(state.mutationJournal);
  if (state.timeBridgeJournal) assertTimeBridgeJournal_(state.timeBridgeJournal);
  if (state.deadLetterJournal) assertTimeBridgeDeadLetterJournal_(state.deadLetterJournal);
  if (state.pendingEventDeletions) assertPendingEventDeletionsTable_(state.pendingEventDeletions);
  if (state.deadLetterEventDeletions) assertDeadLetterEventDeletionsTable_(state.deadLetterEventDeletions);
  if (state.calendarProjection) assertCalendarProjection_(state.calendarProjection);
  if (state.bootstrap) assertBootstrapState_(state.bootstrap);
  if (state.recurrenceAdvancement) assertRecurrenceAdvancementState_(state.recurrenceAdvancement);
  if (state.cadence) assertCadenceState_(state.cadence);
  const legacy = cloneStateForValidation_(state);
  delete legacy.subtasks;
  delete legacy.timeBridgeJournal;
  delete legacy.deadLetterJournal;
  delete legacy.pendingEventDeletions;
  delete legacy.deadLetterEventDeletions;
  delete legacy.calendarProjection;
  delete legacy.bootstrap;
  delete legacy.recurrenceAdvancement;
  delete legacy.cadence;
  legacy.schema = 3;
  Object.keys(legacy.g2m || {}).forEach(function(gId) {
    const rec = legacy.g2m[gId];
    if (!rec || typeof rec !== 'object') return;
    delete rec.fp;
    delete rec.res;
    delete rec.fc;
    delete rec.rem;
    delete rec.td;
    delete rec.recCode;
    delete rec.rst;
    delete rec.nfp;
  });
  assertStrictSchema3StateShape_(legacy, 'STATE_MALFORMED');
  assertOrdinaryMappingExtras_(state);
  assertListMapOneToOne_(legacy, 'STATE_MALFORMED');
  if (!isStateObject_(state.subtasks)) throw new Error('STATE_MALFORMED: schema=4 subtasks must be an object; overwrite refused.');
  assertKnownObjectKeys_(state.subtasks, [
  'mappings', 'parents', 'createJournal', 'pendingDeletions', 'deletionJournal', 'moveJournal', 'conflicts', 'tombstones'
  ], 'schema=4 subtasks', 'STATE_MALFORMED');
  ['mappings', 'parents', 'createJournal', 'pendingDeletions', 'deletionJournal', 'moveJournal', 'conflicts', 'tombstones'].forEach(function(field) {
    if (!Object.prototype.hasOwnProperty.call(state.subtasks, field)) throw new Error('STATE_MALFORMED: schema=4 subtasks missing ' + field + '; overwrite refused.');
  });
  const mappings = state.subtasks.mappings;
  if (!isStateObject_(mappings)) throw new Error('STATE_MALFORMED: subtasks.mappings must be an object; overwrite refused.');
  Object.keys(mappings).forEach(function(gChildId) {
    assertSubtaskId_(gChildId, 'subtasks.mappings key');
    const mapping = mappings[gChildId];
    if (!isStateObject_(mapping)) throw new Error('STATE_MALFORMED: subtasks.mappings[' + gChildId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(mapping, ['gParentId', 'msChecklistId', 'parentMsId', 'parentMsListId', 'base'], 'subtasks.mappings[' + gChildId + ']', 'STATE_MALFORMED');
    if (Object.keys(mapping).length !== 2 && !Object.prototype.hasOwnProperty.call(mapping, 'base')) throw new Error('STATE_MALFORMED: subtasks.mappings[' + gChildId + '] has missing fields; overwrite refused.');
    assertSubtaskId_(mapping.gParentId, 'subtasks.mappings[' + gChildId + '].gParentId');
    assertSubtaskId_(mapping.msChecklistId, 'subtasks.mappings[' + gChildId + '].msChecklistId');
    if (mapping.base !== undefined) {
      if (!isStateObject_(mapping.base) || Object.keys(mapping.base).some(function(key) { return ['title', 'completed'].indexOf(key) < 0; }) ||
          typeof mapping.base.title !== 'string' || !mapping.base.title || typeof mapping.base.completed !== 'boolean') {
        throw new Error('STATE_MALFORMED: subtasks.mappings[' + gChildId + '].base is invalid; overwrite refused.');
      }
    }
    ['parentMsId', 'parentMsListId'].forEach(function(field) {
      if (mapping[field] !== undefined) assertSubtaskId_(mapping[field], 'subtasks.mappings[' + gChildId + '].' + field);
    });
  });
  assertRelationshipParentTable_(state.subtasks.parents);
  assertSubtaskTable_(state.subtasks.pendingDeletions, 'pendingDeletions', true);
  assertSubtaskTombstoneTable_(state.subtasks.tombstones);
  assertSubtaskTable_(state.subtasks.createJournal, 'createJournal', true);
  assertSubtaskTable_(state.subtasks.deletionJournal, 'deletionJournal', true);
  assertSubtaskTable_(state.subtasks.moveJournal, 'moveJournal', true);
  assertSubtaskTable_(state.subtasks.conflicts, 'conflicts', true);
  assertSubtaskOwnershipRecordShapes_(state.subtasks);
  ['createJournal', 'deletionJournal', 'moveJournal', 'conflicts', 'pendingDeletions'].forEach(function(field) {
    Object.keys(state.subtasks[field]).forEach(function(key) {
      const record = state.subtasks[field][key];
      ['gChildId', 'oldGChildId', 'newGChildId', 'sourceGChildId', 'targetGChildId'].forEach(function(idField) {
        if (record[idField] && Object.prototype.hasOwnProperty.call(state.g2m, record[idField])) {
          throw new Error('STATE_MALFORMED: subtask gChildId overlaps ordinary g2m mapping; overwrite refused.');
        }
      });
    });
  });
  Object.keys(mappings).forEach(function(gChildId) {
    if (Object.prototype.hasOwnProperty.call(state.g2m, gChildId)) throw new Error('STATE_MALFORMED: subtask gChildId overlaps ordinary g2m mapping; overwrite refused.');
  });
}

function assertCadenceState_(cadence) {
  if (!isStateObject_(cadence)) throw new Error('STATE_MALFORMED: cadence must be an object; overwrite refused.');
  assertKnownObjectKeys_(cadence, ['roundCounter', 'msDeltaLinks', 'googleUpdatedMin'],
    'cadence', 'STATE_MALFORMED');
  if (!Number.isInteger(cadence.roundCounter) || cadence.roundCounter < 0) {
    throw new Error('STATE_MALFORMED: cadence.roundCounter must be a non-negative integer; overwrite refused.');
  }
  ['msDeltaLinks', 'googleUpdatedMin'].forEach(function(field) {
    if (!isStateObject_(cadence[field])) {
      throw new Error('STATE_MALFORMED: cadence.' + field + ' must be an object; overwrite refused.');
    }
    Object.keys(cadence[field]).forEach(function(key) {
      if (typeof cadence[field][key] !== 'string') {
        throw new Error('STATE_MALFORMED: cadence.' + field + '[' + key + '] must be a string; overwrite refused.');
      }
    });
  });
}

function assertRetiredPairsTable_(table) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: retiredPairs must be an object; overwrite refused.');
  Object.keys(table).forEach(function(gId) {
    const rec = table[gId];
    if (!isStateObject_(rec)) throw new Error('STATE_MALFORMED: retiredPairs[' + gId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(rec,
      ['gId', 'msId', 'gListId', 'msListId', 'retiredAt', 'retiredRoundId', 'reason', 'ttlExpiresAt', 'fp'],
      'retiredPairs[' + gId + ']', 'STATE_MALFORMED');
    if (Object.prototype.hasOwnProperty.call(rec, 'ttlExpiresAt') &&
        typeof rec.ttlExpiresAt !== 'number') {
      throw new Error('STATE_MALFORMED: retiredPairs[' + gId + '].ttlExpiresAt must be a number; overwrite refused.');
    }
  });
}

function assertAbsenceHoldsTable_(table) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: absenceHolds must be an object; overwrite refused.');
  Object.keys(table).forEach(function(gId) {
    const rec = table[gId];
    if (!isStateObject_(rec)) throw new Error('STATE_MALFORMED: absenceHolds[' + gId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(rec,
      ['gId', 'msId', 'gListId', 'msListId', 'missingSide', 'heldAt', 'heldRoundId', 'reason', 'resolved'],
      'absenceHolds[' + gId + ']', 'STATE_MALFORMED');
  });
}

function assertListCreateGuardsTable_(table) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: listCreateGuards must be an object; overwrite refused.');
  Object.keys(table).forEach(function(listId) {
    const rec = table[listId];
    if (!isStateObject_(rec)) throw new Error('STATE_MALFORMED: listCreateGuards[' + listId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(rec, ['reason', 'since'], 'listCreateGuards[' + listId + ']', 'STATE_MALFORMED');
  });
}

/* W1c mutation journal.  Only bounded, non-content fields are allowed: the
 * payload fingerprint and provider diagnostics, never the request body. */
function assertMutationJournalTable_(table) {
  if (!isStateObject_(table)) throw new Error('STATE_MALFORMED: mutationJournal must be an object; overwrite refused.');
  Object.keys(table).forEach(function(gId) {
    const rec = table[gId];
    if (!isStateObject_(rec)) throw new Error('STATE_MALFORMED: mutationJournal[' + gId + '] must be an object; overwrite refused.');
    assertKnownObjectKeys_(rec,
      ['jv', 'gId', 'msId', 'gListId', 'msListId', 'phase', 'reason', 'payloadFp',
        'httpStatus', 'providerCode', 'providerMessage', 'attempts',
        'firstFailedAt', 'lastFailedAt', 'abandonedAt', 'partial'],
      'mutationJournal[' + gId + ']', 'STATE_MALFORMED');
    if (!Number.isInteger(rec.jv)) {
      throw new Error('STATE_MALFORMED: mutationJournal[' + gId + '].jv must be an integer; overwrite refused.');
    }
    if (rec.phase !== 'OPEN' && rec.phase !== 'ABANDONED') {
      throw new Error('STATE_MALFORMED: mutationJournal[' + gId + '].phase is invalid; overwrite refused.');
    }
    if (rec.payloadFp !== undefined && rec.payloadFp !== null &&
        (typeof rec.payloadFp !== 'string' || !/^[0-9a-f]{32}$/.test(rec.payloadFp))) {
      throw new Error('STATE_MALFORMED: mutationJournal[' + gId + '].payloadFp is invalid; overwrite refused.');
    }
    if (rec.httpStatus !== undefined && rec.httpStatus !== null && typeof rec.httpStatus !== 'number') {
      throw new Error('STATE_MALFORMED: mutationJournal[' + gId + '].httpStatus must be a number; overwrite refused.');
    }
    if (rec.attempts !== undefined && (!Number.isInteger(rec.attempts) || rec.attempts < 0)) {
      throw new Error('STATE_MALFORMED: mutationJournal[' + gId + '].attempts is invalid; overwrite refused.');
    }
  });
}

// The only schema versions this code can author or migrate forward. A higher
// version written by newer code is rejected by normalizeState_ (fail-closed: no
// write, no silent downgrade). See isStateSchemaWritable_ below.
const MAX_STATE_SCHEMA_VERSION_ = 4;

function isStateSchemaWritable_(schema) {
  return schema === 2 || schema === 3 || schema === MAX_STATE_SCHEMA_VERSION_;
}

function normalizeState_(state) {
  if (state === undefined || state === null) return newState_();
  if (!isStateObject_(state)) throw new Error('STATE_MALFORMED: Sync state must be an object; overwrite refused.');
  const source = cloneStateForValidation_(state);
  if (source.schema !== 2 && source.schema !== 3 && source.schema !== MAX_STATE_SCHEMA_VERSION_) {
    throw new Error('STATE_SCHEMA_UNSUPPORTED: Only schema=2, schema=3, or schema=' + MAX_STATE_SCHEMA_VERSION_ + ' supported; overwrite refused.');
  }
  let canonical;
  if (source.schema === 4) {
    if (!isStateObject_(source.subtasks)) throw new Error('STATE_MALFORMED: schema=4 subtasks missing; overwrite refused.');
    assertStrictSchema4StateShape_(source);
    const subtasks = source.subtasks;
    const mappingExtras = {};
    Object.keys(source.g2m || {}).forEach(function(gId) {
      const rec = source.g2m[gId];
      if (!rec || typeof rec !== 'object') return;
      const extra = {};
      if (rec.fp) extra.fp = rec.fp;
      if (rec.res) extra.res = rec.res;
      if (rec.fc) extra.fc = rec.fc;
      if (rec.rem) extra.rem = rec.rem;
      if (rec.td) extra.td = rec.td;
      if (rec.recCode) extra.recCode = rec.recCode;
      if (rec.rst !== undefined) extra.rst = rec.rst;
      if (rec.nfp) extra.nfp = rec.nfp;
      if (Object.keys(extra).length) mappingExtras[gId] = extra;
    });
    const legacy = cloneStateForValidation_(source);
    delete legacy.subtasks;
    delete legacy.resourceObservationCursor;
    delete legacy.resourceJournalConvergedRounds;
    delete legacy.timeBridgeJournal;
    delete legacy.deadLetterJournal;
    delete legacy.pendingEventDeletions;
    delete legacy.deadLetterEventDeletions;
    delete legacy.calendarProjection;
    delete legacy.bootstrap;
    delete legacy.recurrenceAdvancement;
    legacy.schema = 3;
    Object.keys(legacy.g2m || {}).forEach(function(gId) {
      const rec = legacy.g2m[gId];
      if (!rec || typeof rec !== 'object') return;
      delete rec.fp;
      delete rec.res;
      delete rec.fc;
      delete rec.rem;
      delete rec.td;
      delete rec.recCode;
      delete rec.rst;
      delete rec.nfp;
    });
    const normalizedLegacy = normalizeStateV3_(legacy);
    canonical = source;
    Object.keys(normalizedLegacy).forEach(function(key) { canonical[key] = normalizedLegacy[key]; });
    canonical.schema = 4;
    canonical.subtasks = subtasks;
    Object.keys(mappingExtras).forEach(function(gId) {
      if (!canonical.g2m || !canonical.g2m[gId]) return;
      if (mappingExtras[gId].fp) canonical.g2m[gId].fp = mappingExtras[gId].fp;
      if (mappingExtras[gId].res) canonical.g2m[gId].res = mappingExtras[gId].res;
      if (mappingExtras[gId].fc) canonical.g2m[gId].fc = mappingExtras[gId].fc;
      if (mappingExtras[gId].rem) canonical.g2m[gId].rem = mappingExtras[gId].rem;
      if (mappingExtras[gId].td) canonical.g2m[gId].td = mappingExtras[gId].td;
      if (mappingExtras[gId].recCode) canonical.g2m[gId].recCode = mappingExtras[gId].recCode;
      if (mappingExtras[gId].rst !== undefined) canonical.g2m[gId].rst = mappingExtras[gId].rst;
      if (mappingExtras[gId].nfp) canonical.g2m[gId].nfp = mappingExtras[gId].nfp;
    });
  } else {
    // bootstrap is a v4-only table.  Strip it before the strict legacy
    // validation so a re-labelled newState_ fixture (or any legacy carrier)
    // still migrates cleanly; the v4 default below re-adds it afterwards.
    delete source.bootstrap;
    // normalizeStateV3_ performs the deployed strict source validation and
    // the existing schema-2-to-3 migration on the cloned value.
    canonical = normalizeStateV3_(source);
    canonical.schema = 4;
    canonical.subtasks = {
      mappings: {}, parents: {}, createJournal: {}, pendingDeletions: {},
      deletionJournal: {}, moveJournal: {}, conflicts: {}, tombstones: { g: {}, ms: {} }
    };
  }
  if (canonical.updatedAt === undefined) canonical.updatedAt = null;
  if (canonical.resourceObservationCursor === undefined) canonical.resourceObservationCursor = 0;
  if (canonical.resourceJournalConvergedRounds === undefined) canonical.resourceJournalConvergedRounds = 0;
  if (canonical.retentionPurgeWatermarkMs === undefined) canonical.retentionPurgeWatermarkMs = 0;
  if (canonical.timeBridgeJournal === undefined) canonical.timeBridgeJournal = null;
  if (canonical.deadLetterJournal === undefined) canonical.deadLetterJournal = [];
  if (canonical.pendingEventDeletions === undefined) canonical.pendingEventDeletions = [];
  if (canonical.deadLetterEventDeletions === undefined) canonical.deadLetterEventDeletions = [];
  if (canonical.bootstrap === undefined) {
    // Migration rule: a state that already carries task mappings predates the
    // bootstrap gate and must never be blocked by it.  An empty mapping table
    // is a cold start; its first round runs adoption and may gate creation.
    const hasTaskMappings = Object.keys(canonical.g2m || {}).length > 0 ||
      Object.keys(canonical.m2g || {}).length > 0;
    canonical.bootstrap = {
      status: hasTaskMappings ? 'done' : 'pending',
      plan: null, adoptedCount: 0, confirmedAt: null
    };
  }
  assertStrictSchema4StateShape_(canonical);
  replaceStateContents_(state, canonical);
  return state;
}

/* Return ownership only; this function never repairs or writes state. */
function subtaskOwnershipReservations_(state) {
  const result = {
    reservedGoogleIds: {},
    reservedMicrosoftIds: {},
    quarantined: []
  };
  const sub = state && state.subtasks;
  if (!isStateObject_(sub)) return result;
  function reserve(side, id) {
    if (typeof id !== 'string' || !id) return;
    const table = side === 'g' ? result.reservedGoogleIds : result.reservedMicrosoftIds;
    table[id] = true;
  }
  function quarantine(code) {
    if (result.quarantined.length >= 8 || result.quarantined.some(function(item) { return item.code === code; })) return;
    result.quarantined.push({ code: code });
  }
  function inspectRecord(tableName, key, record) {
    if (!isStateObject_(record)) return;
    if (record.gChildId) reserve('g', record.gChildId);
    if (record.msChecklistId) reserve('m', record.msChecklistId);
    if (record.nextMsChecklistId) reserve('m', record.nextMsChecklistId);
    if (record.gParentId && (!state.g2m || !state.g2m[record.gParentId])) quarantine('PARENT_MAPPING_MISMATCH');
  }
  const mappings = isStateObject_(sub.mappings) ? sub.mappings : {};
  Object.keys(mappings).forEach(function(gChildId) {
    reserve('g', gChildId);
    inspectRecord('mappings', gChildId, mappings[gChildId]);
  });
  const mappingChecklistOwners = {};
  Object.keys(mappings).forEach(function(gChildId) {
    const msChecklistId = mappings[gChildId] && mappings[gChildId].msChecklistId;
    if (!msChecklistId) return;
    if (mappingChecklistOwners[msChecklistId] && mappingChecklistOwners[msChecklistId] !== gChildId) {
      quarantine('DUPLICATE_CHECKLIST_IDENTITY');
    } else {
      mappingChecklistOwners[msChecklistId] = gChildId;
    }
  });
  ['createJournal', 'deletionJournal', 'moveJournal', 'conflicts', 'pendingDeletions'].forEach(function(tableName) {
    const table = isStateObject_(sub[tableName]) ? sub[tableName] : {};
    Object.keys(table).forEach(function(key) { inspectRecord(tableName, key, table[key]); });
  });
  if (isStateObject_(sub.tombstones)) {
    Object.keys(sub.tombstones.g || {}).forEach(function(gChildId) { reserve('g', gChildId); });
    Object.keys(sub.tombstones.ms || {}).forEach(function(key) {
      try {
        const parsed = JSON.parse(key);
        if (parsed && typeof parsed.msChecklistId === 'string') reserve('m', parsed.msChecklistId);
      } catch (ignored) {}
    });
  }
  const googleOwners = {};
  ['mappings', 'createJournal', 'deletionJournal', 'moveJournal', 'conflicts', 'pendingDeletions'].forEach(function(tableName) {
    const table = isStateObject_(sub[tableName]) ? sub[tableName] : {};
    Object.keys(table).forEach(function(key) {
      const record = table[key];
      const child = record && (record.gChildId || key);
      if (!child) return;
      const checklist = record && record.msChecklistId;
      if (googleOwners[child] && checklist && googleOwners[child] !== checklist) quarantine('DUPLICATE_SUBTASK_GOOGLE_ID');
      else if (checklist) googleOwners[child] = checklist;
    });
  });
  const checklistOwners = {};
  ['createJournal', 'deletionJournal', 'moveJournal', 'conflicts', 'pendingDeletions'].forEach(function(tableName) {
    const table = isStateObject_(sub[tableName]) ? sub[tableName] : {};
    Object.keys(table).forEach(function(key) {
      const record = table[key];
      if (!record || !record.msChecklistId) return;
      const child = record.gChildId || key;
      if (checklistOwners[record.msChecklistId] && checklistOwners[record.msChecklistId] !== child) quarantine('DUPLICATE_CHECKLIST_IDENTITY');
      else checklistOwners[record.msChecklistId] = child;
    });
  });
  return result;
}

function validateImportedState_(state) {
  if (state && state.schema === 4) {
    const legacy = cloneStateForValidation_(state);
    delete legacy.subtasks;
    delete legacy.resourceObservationCursor;
    delete legacy.resourceJournalConvergedRounds;
    delete legacy.timeBridgeJournal;
    delete legacy.deadLetterJournal;
    delete legacy.pendingEventDeletions;
    delete legacy.deadLetterEventDeletions;
    delete legacy.calendarProjection;
    delete legacy.bootstrap;
    legacy.schema = 3;
    Object.keys(legacy.g2m || {}).forEach(function(gId) {
      const rec = legacy.g2m[gId];
      if (!rec || typeof rec !== 'object') return;
      delete rec.fp;
      delete rec.res;
      delete rec.fc;
      delete rec.rem;
      delete rec.td;
      delete rec.recCode;
    });
    validateImportedStateLegacy_(legacy);
    try { assertStrictSchema4StateShape_(state); }
    catch (e) { throw new Error('IMPORT_INVALID_STATE: ' + e.message.replace(/^STATE_MALFORMED:\s*/, '')); }
    return state;
  }
  return validateImportedStateLegacy_(state);
}
