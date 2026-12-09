import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runGasFilesInContext } from './gas-loader.mjs';

// v2.0 P5-core — bounded per-round remote task deletion (K=15).
//
// The two-phase intent contract (durable journal commit -> remote DELETE ->
// completion commit) already existed since v0.5.0.  What P5 adds is the ceiling
// on how many confirmed candidates one round may delete remotely, so a large
// backlog cannot put every delete beyond a single checkpoint at risk.
//
// Two invariants are load-bearing and were both broken by a naive slice():
//   1. A deferred candidate must not keep a prepared journal (recovery would
//      delete a task this round chose not to touch).
//   2. A deferred candidate must be demoted to confirmations=1, because
//      normalizeStateV3_ discards any 2/2 candidate that owns no journal.

function propertyStore(initial = {}) {
  const values = { ...initial };
  return {
    values,
    getProperty(key) { return Object.hasOwn(values, key) ? values[key] : null; },
    getProperties() { return { ...values }; },
    getKeys() { return Object.keys(values); },
    setProperty(key, value) { values[key] = String(value); },
    setProperties(entries) { for (const [k, v] of Object.entries(entries)) values[k] = String(v); },
    deleteProperty(key) { delete values[key]; },
    deleteAllProperties() { for (const k of Object.keys(values)) delete values[k]; }
  };
}

function appsScriptUtilities() {
  return {
    DigestAlgorithm: { SHA_256: 'SHA-256' },
    Charset: { UTF_8: 'UTF-8' },
    newBlob: (data) => ({ getBytes: () => Array.from(Buffer.from(data)), getDataAsString: () => String(data) }),
    gzip: (b) => b, ungzip: (b) => b,
    base64Encode: (data) => Buffer.from(typeof data === 'string' ? data : data).toString('base64'),
    base64Decode: (data) => Array.from(Buffer.from(data, 'base64')),
    computeDigest: () => [],
    sleep: () => {}
  };
}

function loadContext() {
  const scriptStore = propertyStore();
  const userStore = propertyStore();
  const context = vm.createContext({
    console,
    PropertiesService: {
      getScriptProperties: () => scriptStore,
      getUserProperties: () => userStore
    },
    ScriptApp: { getOAuthToken: () => 'test-token' },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{}' }) }
  });
  context.Utilities = appsScriptUtilities();
  context.LockService = {
    getUserLock: () => ({ waitLock() {}, releaseLock() {} }),
    getScriptLock: () => ({ waitLock() {}, releaseLock() {} })
  };
  runGasFilesInContext(context);
  return { context, scriptStore, userStore };
}

function scenario(context, count) {
  const state = context.newState_();
  state.schema = 4;
  state.listMap = { 'g-list': 'ms-list' };
  const snap = {
    inventoryComplete: true,
    activeGListIds: { 'g-list': true },
    gTaskInventoryListIds: { 'g-list': true },
    msTaskInventoryListIds: { 'ms-list': true },
    gTasksById: {},
    msTasksById: {},
    gListByTask: {},
    msListByTask: {},
    safety: { allowDeletions: true }
  };
  for (let i = 1; i <= count; i++) {
    const gId = 'g-task-' + String(i).padStart(4, '0');
    const msId = 'ms-task-' + String(i).padStart(4, '0');
    state.g2m[gId] = {
      msId: msId,
      gListId: 'g-list',
      msListId: 'ms-list',
      gUpdated: '2026-09-01T00:00:00Z',
      msUpdated: '2026-09-01T00:00:00Z'
    };
    state.m2g[msId] = gId;
    state.pendingTaskDeletions[gId] = {
      gId: gId,
      msId: msId,
      missingSide: 'google',
      gListId: 'g-list',
      msListId: 'ms-list',
      confirmations: 2,
      lastRoundId: 'round-current',
      gUpdated: '2026-09-01T00:00:00Z',
      msUpdated: '2026-09-01T00:00:00Z'
    };
    snap.msTasksById[msId] = { id: msId, title: 'Task ' + i, lastModifiedDateTime: '2026-09-01T00:00:00Z' };
    snap.msListByTask[msId] = 'ms-list';
  }
  return { state, snap };
}

function progress() {
  return { durableJournalTaskIds: {}, invalidatedCandidateTaskIds: {}, discardCandidateTaskIds: {} };
}

test('P5: one round deletes at most K=15 confirmed candidates', () => {
  const { context } = loadContext();
  const { state, snap } = scenario(context, 40);
  let saveCalls = 0;
  context.persistSyncState_ = () => { saveCalls += 1; };
  const deleted = [];
  context.deleteMsTask_ = (listId, taskId) => { deleted.push(taskId); };

  context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());

  assert.equal(deleted.length, 15, 'remote deletes must be capped at K=15');
  assert.equal(saveCalls, 1, 'the selected slice still commits in ONE durable journal save');
});

test('P5: deferred candidates keep no prepared journal', () => {
  const { context } = loadContext();
  const { state, snap } = scenario(context, 40);
  context.persistSyncState_ = () => {};
  context.deleteMsTask_ = () => {};

  context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());

  const journalIds = Object.keys(state.deletionJournal);
  assert.equal(journalIds.length, 0, 'all journals are finalized or withdrawn');
  const deferred = state.pendingTaskDeletions;
  assert.equal(Object.keys(deferred).length, 25, 'over-cap candidates must stay pending');
  Object.keys(deferred).forEach((gId) => {
    assert.ok(!journalIds.includes(gId), 'a deferred candidate must not own a journal');
  });
});

test('P5: deferred candidates are demoted to 1/2 so normalizeStateV3_ keeps them', () => {
  const { context } = loadContext();
  const { state, snap } = scenario(context, 40);
  context.persistSyncState_ = () => {};
  context.deleteMsTask_ = () => {};

  context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());

  Object.keys(state.pendingTaskDeletions).forEach((gId) => {
    const candidate = state.pendingTaskDeletions[gId];
    assert.equal(candidate.confirmations, 1,
      'a 2/2 candidate without a journal is discarded by normalizeStateV3_');
  });
  // Prove the invariant end to end: normalization must not drop them.
  const before = Object.keys(state.pendingTaskDeletions).length;
  context.normalizeState_(state);
  assert.equal(Object.keys(state.pendingTaskDeletions).length, before,
    'normalizeState_ must not discard deferred candidates');
});

test('P5: a backlog below the cap is deleted in full in one round', () => {
  const { context } = loadContext();
  const { state, snap } = scenario(context, 5);
  context.persistSyncState_ = () => {};
  const deleted = [];
  context.deleteMsTask_ = (listId, taskId) => { deleted.push(taskId); };

  context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());

  assert.equal(deleted.length, 5, 'no deferral when the backlog fits the cap');
  assert.equal(Object.keys(state.pendingTaskDeletions).length, 0);
});

test('P5: deferred candidates are re-selectable on the next round', () => {
  const { context } = loadContext();
  const { state, snap } = scenario(context, 40);
  context.persistSyncState_ = () => {};
  const deleted = [];
  context.deleteMsTask_ = (listId, taskId) => { deleted.push(taskId); };

  context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());
  assert.equal(deleted.length, 15);

  // Round 2: the deferred 25 are re-confirmed by the ordinary path and the
  // next slice of 15 is deleted.
  Object.keys(state.pendingTaskDeletions).forEach((gId) => {
    state.pendingTaskDeletions[gId].confirmations = 2;
    state.pendingTaskDeletions[gId].lastRoundId = 'round-next';
  });
  context.applyConfirmedTaskDeletions_(state, snap, 'round-next', progress());

  assert.equal(deleted.length, 30, 'the next round must make progress on the backlog');
});

test('P5: a crash after the journal save leaves only selected journals recoverable', () => {
  const { context } = loadContext();
  const { state, snap } = scenario(context, 40);
  context.persistSyncState_ = () => {};
  const deleted = [];
  context.deleteMsTask_ = (listId, taskId) => {
    deleted.push(taskId);
    if (taskId === 'ms-task-0002') throw new Error('SIMULATED_CRASH_DURING_DELETE');
  };

  assert.throws(() => {
    context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());
  }, /SIMULATED_CRASH_DURING_DELETE/);

  // Only the selected slice may own a journal; a deferred candidate must never
  // be recoverable as a delete this round chose not to perform.  The crash
  // aborts before the demotion pass, so deferred candidates are still 2/2 here.
  // Candidates 1..15 are the selected slice (their journals legitimately
  // survive for recovery); candidates 16..40 were deferred and must own none.
  const journalIds = Object.keys(state.deletionJournal);
  assert.ok(journalIds.length > 0 && journalIds.length <= 15,
    'only the selected slice may own journals, got ' + journalIds.length);
  journalIds.forEach((gId) => {
    const index = Number(gId.replace('g-task-', ''));
    assert.ok(index <= 15,
      'only the selected slice (1..15) may own a journal, found ' + gId);
  });
  for (let i = 16; i <= 40; i++) {
    const gId = 'g-task-' + String(i).padStart(4, '0');
    assert.ok(!journalIds.includes(gId),
      'a deferred candidate must not own a journal: ' + gId);
  }
});

test('P5: the cap is exactly 15', () => {
  //  declarations do not become vm-context properties, so prove the cap
  // behaviorally with a backlog of exactly 16 instead of reading the constant.
  const { context } = loadContext();
  const { state, snap } = scenario(context, 16);
  context.persistSyncState_ = () => {};
  const deleted = [];
  context.deleteMsTask_ = (listId, taskId) => { deleted.push(taskId); };
  context.applyConfirmedTaskDeletions_(state, snap, 'round-current', progress());
  assert.equal(deleted.length, 15, 'a backlog of 16 must still cap at 15');
  assert.equal(Object.keys(state.pendingTaskDeletions).length, 1, 'exactly one candidate deferred');
});
