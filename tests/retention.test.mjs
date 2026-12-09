import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runGasFilesInContext } from './gas-loader.mjs';

// v2.0 P4-lite — completed-task retention (PURGE only).
//
// T1 gate: expired completed pairs are evicted from Hot State, untouched remote
// completed tasks are NOT re-imported as new active tasks, and zero Drive API
// calls are made.  The anti-resurrection half is the load-bearing part: without
// it, eviction alone would make the still-present remote task look unmapped and
// taskCreateBatchCandidates_ would recreate it as a duplicate.

const DAY_MS = 24 * 60 * 60 * 1000;

function load(props = {}) {
  const values = { ...props };
  const store = {
    getProperty(k) { return Object.prototype.hasOwnProperty.call(values, k) ? values[k] : null; },
    setProperty(k, v) { values[k] = String(v); },
    deleteProperty(k) { delete values[k]; }
  };
  const c = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    PropertiesService: { getScriptProperties: () => store, getUserProperties: () => store },
    Session: { getScriptTimeZone: () => 'UTC' },
    Utilities: {
      sleep() {},
      getUuid: () => '00000000-0000-4000-8000-000000000000',
      computeDigest: () => new Array(32).fill(7),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' }
    }
  });
  runGasFilesInContext(c);
  return c;
}

function completedPair(id, completedIso) {
  return {
    gTask: { id: `g${id}`, title: `Task ${id}`, notes: '', status: 'completed', completed: completedIso, updated: completedIso },
    msTask: { id: `m${id}`, title: `Task ${id}`, status: 'completed', completedDateTime: completedIso, lastModifiedDateTime: completedIso }
  };
}

function stateWithPair(c, id, completedIso) {
  const state = c.newState_();
  const pair = completedPair(id, completedIso);
  state.g2m[pair.gTask.id] = {
    msId: pair.msTask.id,
    gListId: 'gList',
    msListId: 'msList',
    gUpdated: completedIso,
    msUpdated: completedIso,
    fp: null
  };
  state.m2g[pair.msTask.id] = pair.gTask.id;
  return { state, pair };
}

function snapOf(pairs, gList = 'gList', msList = 'msList') {
  const gTasksById = {}, msTasksById = {}, gListByTask = {}, msListByTask = {};
  pairs.forEach((p) => {
    gTasksById[p.gTask.id] = p.gTask;
    msTasksById[p.msTask.id] = p.msTask;
    gListByTask[p.gTask.id] = gList;
    msListByTask[p.msTask.id] = msList;
  });
  return {
    activeGListIds: { [gList]: true },
    gTaskInventoryListIds: { [gList]: true },
    msTaskInventoryListIds: { [msList]: true },
    inventoryComplete: true,
    safety: { allowDeletions: true, allowTaskMoves: false },
    gTasksById, msTasksById, gListByTask, msListByTask
  };
}

test('PURGE evicts a pair completed past the deadline and leaves retired evidence', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.mode, 'PURGE');
  assert.equal(report.purged, 1);
  assert.equal(state.g2m[pair.gTask.id], undefined, 'mapping must be evicted');
  assert.equal(state.m2g[pair.msTask.id], undefined, 'reverse mapping must be evicted');
  const retired = state.retiredPairs[pair.gTask.id];
  assert.ok(retired, 'retired evidence must exist');
  assert.equal(retired.reason, 'RETENTION_PURGE');
  assert.equal(retired.msId, pair.msTask.id);
});

test('PURGE keeps a pair completed inside the deadline', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const recent = new Date(Date.now() - 5 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', recent);
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.purged, 0);
  assert.ok(state.g2m[pair.gTask.id], 'recent pair must survive');
});

test('PURGE requires BOTH sides completed past the deadline', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const fresh = new Date(Date.now() - 1 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  // Microsoft only just completed: the LATER timestamp governs.
  pair.msTask.completedDateTime = fresh;
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.purged, 0, 'later completion must block eviction');
  assert.ok(state.g2m[pair.gTask.id]);
});

test('PURGE never evicts when a provider completion timestamp is missing', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  delete pair.gTask.completed;
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.purged, 0, 'unknown clock must fail closed');
});

test('T1 anti-resurrection: an evicted completed task is not re-imported as a new create candidate', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  state.listMap.gList = 'msList';
  const snap = snapOf([pair]);
  c.runCompletedRetentionSweep_(state, snap, 'round-1', Date.now(), null);
  // The remote tasks still exist and now look unmapped.  The guard must hold
  // them out of the create batch on BOTH sides.
  const candidates = c.taskCreateBatchCandidates_(state, snap);
  const ids = candidates.map((x) => x.sourceTaskId);
  assert.ok(!ids.includes(pair.gTask.id), 'retired Google task must not become a create candidate');
  assert.ok(!ids.includes(pair.msTask.id), 'retired Microsoft task must not become a create candidate');
});

test('anti-resurrection releases a re-opened task so the user edit is not blocked', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  state.listMap.gList = 'msList';
  const snap = snapOf([pair]);
  c.runCompletedRetentionSweep_(state, snap, 'round-1', Date.now(), null);
  // The user un-completes the Google task: it must be allowed through again.
  pair.gTask.status = 'needsAction';
  const candidates = c.taskCreateBatchCandidates_(state, snap);
  const ids = candidates.map((x) => x.sourceTaskId);
  assert.ok(ids.includes(pair.gTask.id), 're-opened task must be released');
});

test('anti-resurrection matches a rotated Google id by fingerprint', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  state.listMap.gList = 'msList';
  const snap = snapOf([pair]);
  // Record a real fingerprint baseline on the mapping before eviction.
  const proj = c.ordinaryProjectGoogle_(pair.gTask, {}, null);
  state.g2m[pair.gTask.id].fp = { v: c.ORDINARY_FP_VERSION_ };
  c.ORDINARY_SHARED_FIELDS_.forEach((field) => {
    state.g2m[pair.gTask.id].fp[field] = c.ordinaryFieldFp_(proj, field);
  });
  c.runCompletedRetentionSweep_(state, snap, 'round-1', Date.now(), null);
  assert.ok(state.retiredPairs[pair.gTask.id].fp, 'fingerprint evidence must be retained');
  // Google daily recurrence returns the same logical task under a FRESH id.
  const rotated = { ...pair.gTask, id: 'gRotated' };
  const rotatedSnap = snapOf([{ gTask: rotated, msTask: pair.msTask }]);
  delete rotatedSnap.msTasksById[pair.msTask.id];
  delete rotatedSnap.msListByTask[pair.msTask.id];
  const candidates = c.taskCreateBatchCandidates_(state, rotatedSnap);
  const ids = candidates.map((x) => x.sourceTaskId);
  assert.ok(!ids.includes('gRotated'), 'rotated id must match retired fingerprint');
});

test('retention is OFF unless the mode is PURGE', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30', SYNC_COMPLETED_RETENTION_MODE: 'COLD_STORE' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.mode, 'OFF');
  assert.equal(report.purged, 0, 'unimplemented mode must fail closed');
  assert.ok(state.g2m[pair.gTask.id]);
});

test('retention days below the floor are clamped, never trusted', () => {
  // `const` declarations do not become vm-context properties, so assert the
  // frozen literal rather than reading the constant off the context.
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '1' });
  assert.equal(c.completedRetentionDays_(), 14);
  const bad = load({ SYNC_COMPLETED_RETENTION_DAYS: 'not-a-number' });
  assert.equal(bad.completedRetentionDays_(), 90);
});

test('per-round eviction is bounded so a backlog cannot consume the run', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const pairs = [];
  const state = c.newState_();
  for (let i = 0; i < 40; i++) {
    const p = completedPair(String(i), old);
    state.g2m[p.gTask.id] = { msId: p.msTask.id, gListId: 'gList', msListId: 'msList', gUpdated: old, msUpdated: old, fp: null };
    state.m2g[p.msTask.id] = p.gTask.id;
    pairs.push(p);
  }
  const report = c.runCompletedRetentionSweep_(state, snapOf(pairs), 'round-1', Date.now(), { maxPerRound: 5 });
  assert.equal(report.eligible, 40);
  assert.equal(report.purged, 5, 'must respect the per-round bound');
});

test('oldest eligible pairs are evicted first under the soft watermark', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  const state = c.newState_();
  const oldest = new Date(Date.now() - 400 * DAY_MS).toISOString();
  const newer = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const a = completedPair('old', oldest);
  const b = completedPair('new', newer);
  [a, b].forEach((p) => {
    state.g2m[p.gTask.id] = { msId: p.msTask.id, gListId: 'gList', msListId: 'msList', gUpdated: oldest, msUpdated: oldest, fp: null };
    state.m2g[p.msTask.id] = p.gTask.id;
  });
  c.runCompletedRetentionSweep_(state, snapOf([a, b]), 'round-1', Date.now(), { maxPerRound: 1 });
  assert.equal(state.g2m[a.gTask.id], undefined, 'oldest must go first');
  assert.ok(state.g2m[b.gTask.id], 'newer must survive a bounded round');
});

test('PURGE makes zero Drive calls', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '30' });
  let driveCalls = 0;
  c.DriveApp = { getFileById() { driveCalls++; return null; }, createFile() { driveCalls++; return null; } };
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(driveCalls, 0, 'PURGE must never touch Drive');
});

// --- Live-shape regression -------------------------------------------------
//
// Microsoft returns `completedDateTime` as a dateTimeTimeZone OBJECT, not an
// ISO string.  Every fixture above used a plain string, so the object branch
// was never exercised and `completedAtMsFromMicrosoftTask_` silently returned
// null on real data — which makes `retentionEligiblePair_` permanently
// ineligible and eviction unreachable in production.  These tests pin the
// live shape; the shape was observed on the TEST account on 2026-12-08.

test('Microsoft dateTimeTimeZone OBJECT shape yields a real completion instant', () => {
  const c = load({});
  const msTask = {
    id: 'm1', title: 'Task 1', status: 'completed',
    completedDateTime: { dateTime: '2026-11-07T00:00:00.0000000', timeZone: 'UTC' }
  };
  const ms = c.completedAtMsFromMicrosoftTask_(msTask);
  assert.notEqual(ms, null, 'object shape must not resolve to null');
  assert.equal(ms, Date.parse('2026-11-07T00:00:00.0000000Z'));
});

test('Windows time-zone names in the object shape resolve to an instant', () => {
  const c = load({});
  const msTask = {
    id: 'm1', title: 'Task 1', status: 'completed',
    completedDateTime: { dateTime: '2026-11-07T00:00:00.0000000', timeZone: 'Taipei Standard Time' }
  };
  const ms = c.completedAtMsFromMicrosoftTask_(msTask);
  assert.notEqual(ms, null, 'Windows zone must resolve');
  // 00:00 Taipei is 16:00Z the previous UTC day.
  assert.equal(ms, Date.parse('2026-11-06T16:00:00Z'));
});

test('plain ISO string shape still parses (backward compatible)', () => {
  const c = load({});
  const msTask = {
    id: 'm1', title: 'Task 1', status: 'completed',
    completedDateTime: '2026-11-07T00:00:00.0000000'
  };
  assert.equal(c.completedAtMsFromMicrosoftTask_(msTask), Date.parse('2026-11-07T00:00:00.0000000'));
});

test('unparseable object shape stays fail-closed (null, never evict)', () => {
  const c = load({});
  const shapes = [
    { dateTime: '', timeZone: 'UTC' },
    { timeZone: 'UTC' },
    { dateTime: 'not-a-date', timeZone: 'UTC' },
    { dateTime: '2026-11-07T00:00:00.0000000', timeZone: 'Not/AZone' }
  ];
  shapes.forEach((shape, i) => {
    const ms = c.completedAtMsFromMicrosoftTask_({ id: 'm1', status: 'completed', completedDateTime: shape });
    assert.equal(ms, null, `shape #${i} must fail closed`);
  });
});

test('a live-shape pair past the deadline IS evicted end to end', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '14' });
  const { state, pair } = stateWithPair(c, '1', new Date(Date.now() - 200 * DAY_MS).toISOString());
  // Replace the Microsoft side with the real object shape Graph returns.
  pair.msTask.completedDateTime = {
    dateTime: new Date(Date.now() - 30 * DAY_MS).toISOString().replace('Z', ''),
    timeZone: 'UTC'
  };
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.purged, 1, 'live-shape pair must be eligible and evicted');
  assert.equal(state.g2m[pair.gTask.id], undefined);
  assert.equal(state.retiredPairs[pair.gTask.id].reason, 'RETENTION_PURGE');
});

test('a live-shape pair completed only just now is NOT evicted (later wins)', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '14' });
  const { state, pair } = stateWithPair(c, '1', new Date(Date.now() - 200 * DAY_MS).toISOString());
  pair.msTask.completedDateTime = {
    dateTime: new Date(Date.now() - 1 * DAY_MS).toISOString().replace('Z', ''),
    timeZone: 'UTC'
  };
  const report = c.runCompletedRetentionSweep_(state, snapOf([pair]), 'round-1', Date.now(), null);
  assert.equal(report.purged, 0, 'the later Microsoft clock must block eviction');
  assert.ok(state.g2m[pair.gTask.id]);
});

// --- Post-TTL anti-resurrection (2026-12-09) ------------------------------
//
// `retiredPairs` evidence expires after 30 days (lifecycle.gs
// RETIRED_PAIR_TTL_MS_).  Before the completed-import block, an evicted pair
// whose tombstone had expired looked like an ordinary unmapped completed task
// and was recreated on BOTH sides.  The block must hold on every later day,
// must also cover pairs evicted early under state pressure (whose completion is
// NEWER than the retention deadline), and must fail closed on an unparseable
// clock.  It stays inert unless the mode is PURGE.

function unmappedState(c) {
  const state = c.newState_();
  state.listMap.gList = 'msList';
  return state;
}

test('post-TTL: an evicted pair never resurrects after its 30-day tombstone expires', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const { state, pair } = stateWithPair(c, '1', old);
  state.listMap.gList = 'msList';
  const snap = snapOf([pair]);
  const report = c.runCompletedRetentionSweep_(state, snap, 'round-1', Date.now(), null);
  assert.equal(report.purged, 1);
  assert.equal(state.retentionPurgeWatermarkMs, Date.parse(old),
    'the sweep must record the evicted completion in the scalar watermark');
  // Day 31: the tombstone expires and the evidence is gone.
  state.retiredPairs[pair.gTask.id].ttlExpiresAt = Date.now() - 1;
  c.expireRetiredPairs_(state);
  assert.deepEqual(Object.keys(state.retiredPairs), [], 'tombstone must be expired');
  const ids = c.taskCreateBatchCandidates_(state, snap).map((x) => x.sourceTaskId);
  assert.ok(!ids.includes(pair.gTask.id), 'Google side must not be re-imported after the TTL');
  assert.ok(!ids.includes(pair.msTask.id), 'Microsoft side must not be re-imported after the TTL');
});

test('watermark blocks a completed task that is NEWER than the retention deadline', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90' });
  const recent = new Date(Date.now() - 10 * DAY_MS).toISOString();
  const pair = completedPair('p', recent);
  const snap = snapOf([pair]);
  // Simulates a pair evicted early under state pressure: the watermark was
  // written at eviction time and the tombstone has long expired.
  const state = unmappedState(c);
  state.retentionPurgeWatermarkMs = Date.parse(recent);
  const ids = c.taskCreateBatchCandidates_(state, snap).map((x) => x.sourceTaskId);
  assert.ok(!ids.includes(pair.gTask.id), 'watermark must block the Google side');
  assert.ok(!ids.includes(pair.msTask.id), 'watermark must block the Microsoft side');
  // Control: the deadline alone would have imported it, so the watermark is
  // the load-bearing half of this rule.
  const control = c.taskCreateBatchCandidates_(unmappedState(c), snap).map((x) => x.sourceTaskId);
  assert.ok(control.includes(pair.gTask.id), 'control: without a watermark the task is newer than the deadline');
});

test('completed-import block fails closed on an unparseable completion clock', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90' });
  const state = unmappedState(c);
  const gTask = { id: 'g1', title: 'Task 1', notes: '', status: 'completed', updated: new Date().toISOString() };
  const msTask = {
    id: 'm1', title: 'Task 1', status: 'completed',
    completedDateTime: { dateTime: 'not-a-date', timeZone: 'UTC' }
  };
  const ids = c.taskCreateBatchCandidates_(state, snapOf([{ gTask, msTask }])).map((x) => x.sourceTaskId);
  assert.ok(!ids.includes('g1'), 'a completed Google task without a clock must not be imported');
  assert.ok(!ids.includes('m1'), 'a completed Microsoft task with an unparseable clock must not be imported');
});

test('a recently completed unmapped task still mirrors on both sides', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90' });
  const recent = new Date(Date.now() - 1 * DAY_MS).toISOString();
  const pair = completedPair('1', recent);
  const ids = c.taskCreateBatchCandidates_(unmappedState(c), snapOf([pair])).map((x) => x.sourceTaskId);
  assert.ok(ids.includes(pair.gTask.id), 'a fresh completed Google task must still be mirrored');
  assert.ok(ids.includes(pair.msTask.id), 'a fresh completed Microsoft task must still be mirrored');
});

test('a re-opened old task is never blocked by the completed-import rule', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const pair = completedPair('1', old);
  pair.gTask.status = 'needsAction';
  pair.msTask.status = 'notStarted';
  const ids = c.taskCreateBatchCandidates_(unmappedState(c), snapOf([pair])).map((x) => x.sourceTaskId);
  assert.ok(ids.includes(pair.gTask.id), 'a re-opened Google task must be released');
  assert.ok(ids.includes(pair.msTask.id), 'a re-opened Microsoft task must be released');
});

test('the completed-import block is inert unless the mode is PURGE', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90', SYNC_COMPLETED_RETENTION_MODE: 'OFF' });
  const old = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const pair = completedPair('1', old);
  const ids = c.taskCreateBatchCandidates_(unmappedState(c), snapOf([pair])).map((x) => x.sourceTaskId);
  assert.ok(ids.includes(pair.gTask.id), 'retention OFF keeps the pre-2.0 import behaviour');
  assert.ok(ids.includes(pair.msTask.id), 'retention OFF keeps the pre-2.0 import behaviour');
});

test('the purge watermark never moves backwards', () => {
  const c = load({ SYNC_COMPLETED_RETENTION_DAYS: '90' });
  const state = c.newState_();
  const newer = new Date(Date.now() - 200 * DAY_MS).toISOString();
  const older = new Date(Date.now() - 400 * DAY_MS).toISOString();
  const a = completedPair('a', newer);
  state.g2m[a.gTask.id] = { msId: a.msTask.id, gListId: 'gList', msListId: 'msList', gUpdated: newer, msUpdated: newer, fp: null };
  state.m2g[a.msTask.id] = a.gTask.id;
  c.runCompletedRetentionSweep_(state, snapOf([a]), 'round-1', Date.now(), null);
  const first = state.retentionPurgeWatermarkMs;
  assert.equal(first, Date.parse(newer));
  const b = completedPair('b', older);
  state.g2m[b.gTask.id] = { msId: b.msTask.id, gListId: 'gList', msListId: 'msList', gUpdated: older, msUpdated: older, fp: null };
  state.m2g[b.msTask.id] = b.gTask.id;
  c.runCompletedRetentionSweep_(state, snapOf([b]), 'round-2', Date.now(), null);
  assert.equal(state.retentionPurgeWatermarkMs, first, 'an older eviction must not lower the watermark');
});

test('validator rejects an illegal retentionPurgeWatermarkMs and keeps a legal one', () => {
  const c = load({});
  [-1, 'x', Infinity, NaN].forEach((bad) => {
    const state = c.newState_();
    state.retentionPurgeWatermarkMs = bad;
    assert.throws(() => c.normalizeState_(state), /STATE_MALFORMED.*retentionPurgeWatermarkMs/,
      `value ${String(bad)} must be refused`);
  });
  const good = c.newState_();
  good.retentionPurgeWatermarkMs = 1793980800000;
  c.normalizeState_(good);
  assert.equal(good.retentionPurgeWatermarkMs, 1793980800000, 'a legal watermark survives normalization');
});
