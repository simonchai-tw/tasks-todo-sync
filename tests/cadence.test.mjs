import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runGasFilesInContext } from './gas-loader.mjs';

// v2.0 P5-core — dual-cadence hybrid incremental sync (planner gates G1-G4).
//
// The load-bearing property is not "a fast tick is cheaper" but "a fast tick
// can never be mistaken for a complete inventory".  Every assertion below is
// about an absence-based path staying shut, because that is the 132-item
// fail-closed contract.

const G_LIST = 'gList';
const MS_LIST = 'msList';
const DELTA_BASE = 'https://graph.microsoft.com/v1.0/me/todo/lists/' + MS_LIST + '/tasks/delta';
const PAIR_COUNT = 5;

function load(props = {}) {
  const values = {
    SYNC_LIST_DISCOVERY_MODE: 'explicit',
    SYNC_GOOGLE_LIST_IDS: G_LIST,
    SYNC_LIST_PAIRS_JSON: JSON.stringify([{ googleListId: G_LIST, microsoftListId: MS_LIST }]),
    SYNC_ALLOW_DELETIONS: 'true',
    SYNC_ALLOW_LIST_DELETIONS: 'false',
    SYNC_ALLOW_TASK_MOVES: 'false',
    ...props
  };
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

function googleTask(i, updated = '2026-08-01T00:00:00.000Z') {
  return { id: 'g' + i, title: 'Task ' + i, notes: '', status: 'needsAction', updated };
}

function msTask(i, updated = '2026-08-01T00:00:00.000Z') {
  return {
    id: 'm' + i,
    title: 'Task ' + i,
    body: { contentType: 'html', content: '' },
    status: 'notStarted',
    lastModifiedDateTime: updated
  };
}

/* Install provider stubs.  `scenario` decides what each channel returns:
 *   googleFull / googleIncremental: arrays
 *   msFull: array
 *   msDelta: { items, removedIds } or 'gone' to answer HTTP 410
 */
function installProviders(c, scenario) {
  const calls = { googleFull: 0, googleIncremental: 0, googleSingle: 0,
    msFull: 0, msDelta: 0, msSingle: 0 };
  const googleById = {};
  (scenario.googleFull || []).forEach((t) => { googleById[t.id] = t; });
  const msById = {};
  (scenario.msFull || []).forEach((t) => { msById[t.id] = t; });

  c.gFetch_ = (path) => {
    const [pathname, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    if (pathname === '/users/@me/lists') {
      return { items: [{ id: G_LIST, title: 'Google list' }] };
    }
    const collection = pathname.match(/^\/lists\/([^/]+)\/tasks$/);
    if (collection) {
      if (params.has('updatedMin')) {
        calls.googleIncremental++;
        return { items: (scenario.googleIncremental || []).map((t) => ({ ...t })) };
      }
      calls.googleFull++;
      return { items: (scenario.googleFull || []).map((t) => ({ ...t })) };
    }
    const single = pathname.match(/^\/lists\/([^/]+)\/tasks\/([^/]+)$/);
    if (single) {
      calls.googleSingle++;
      const task = googleById[decodeURIComponent(single[2])];
      if (!task) throw new Error('HTTP 404: task missing');
      return { ...task };
    }
    throw new Error('unexpected Google path ' + path);
  };

  c.graphFetch_ = (url) => {
    if (url === 'https://graph.microsoft.com/v1.0/me/todo/lists') {
      return { value: [{ id: MS_LIST, displayName: 'Microsoft list', isOwner: true,
        isShared: false, wellknownListName: 'none' }] };
    }
    if (url.indexOf('/tasks/delta') >= 0) {
      calls.msDelta++;
      // Only the STORED token is rejected; a tokenless reseed call must succeed
      // so the fallback can seed a fresh deltaLink (planner gate G3).
      if (scenario.msDelta === 'gone' && url.indexOf('SEEDED') >= 0) {
        const error = new Error('HTTP 410: The sync state generation is not found.');
        error.httpStatus = 410;
        throw error;
      }
      // A tokenless call is the reseed path: it returns the whole current set
      // plus a fresh deltaLink even when the previous token was rejected.
      const reseed = scenario.msDelta === 'gone';
      const delta = reseed ? { items: scenario.msFull || [] } : (scenario.msDelta || { items: [] });
      return {
        value: delta.items.map((t) => ({ ...t })),
        '@odata.deltaLink': DELTA_BASE + '?$deltatoken=NEXT' + calls.msDelta
      };
    }
    const collection = url.match(/\/lists\/([^/]+)\/tasks\?/);
    if (collection) {
      calls.msFull++;
      return { value: (scenario.msFull || []).map((t) => ({ ...t })) };
    }
    const single = url.match(/\/lists\/([^/]+)\/tasks\/([^/?]+)$/);
    if (single) {
      calls.msSingle++;
      const task = msById[decodeURIComponent(single[2])];
      if (!task) throw new Error('HTTP 404: task missing');
      return { ...task };
    }
    throw new Error('unexpected Microsoft url ' + url);
  };
  return calls;
}

function seededState(c, { counter = 1, watermarks = true } = {}) {
  const state = c.newState_();
  state.listMap[G_LIST] = MS_LIST;
  // An established install has already closed the cold-start gate; a pending
  // bootstrap is one of the conditions that forces a full tick.
  state.bootstrap.status = 'done';
  state.cadence = {
    roundCounter: counter,
    msDeltaLinks: watermarks ? { [MS_LIST]: DELTA_BASE + '?$deltatoken=SEEDED' } : {},
    googleUpdatedMin: watermarks ? { [G_LIST]: '2026-08-01T00:00:00.000Z' } : {}
  };
  for (let i = 0; i < PAIR_COUNT; i++) {
    const g = googleTask(i);
    const m = msTask(i);
    state.g2m[g.id] = { msId: m.id, gListId: G_LIST, msListId: MS_LIST,
      gUpdated: g.updated, msUpdated: m.lastModifiedDateTime };
    state.m2g[m.id] = g.id;
  }
  return state;
}

function fullScenario() {
  const googleFull = [];
  const msFull = [];
  for (let i = 0; i < PAIR_COUNT; i++) {
    googleFull.push(googleTask(i));
    msFull.push(msTask(i));
  }
  return { googleFull, msFull, googleIncremental: [], msDelta: { items: [], removedIds: [] } };
}

test('G2: a fast tick with an empty delta still reports an incomplete inventory', () => {
  const c = load();
  const state = seededState(c);
  const scenario = fullScenario();
  const calls = installProviders(c, scenario);

  const snap = c.buildSnapshot_(state, Date.now());

  assert.equal(snap.cadenceMode, 'fast', 'seeded watermarks must allow a fast tick');
  assert.equal(snap.inventoryComplete, false,
    'G2: zero delta items out of existing pairs must never look like a complete inventory');
  assert.equal(snap.listInventoryComplete, false, 'list deletion must stay shut on a fast tick');
  assert.equal(c.hasCompleteTaskDeletionInventory_(snap), false);
  assert.equal(calls.googleFull, 0, 'a fast tick must not read the full Google inventory');
  assert.equal(calls.msFull, 0, 'a fast tick must not read the full Microsoft inventory');
  assert.equal(calls.googleIncremental, 1);
  assert.equal(calls.msDelta, 1);
});

test('G2: no absence-based deletion is queued or executed on a fast tick', () => {
  const c = load();
  const state = seededState(c);
  installProviders(c, fullScenario());
  const snap = c.buildSnapshot_(state, Date.now());

  const deleted = [];
  c.deleteMsTask_ = (listId, taskId) => { deleted.push(taskId); };
  c.deleteGTask_ = (listId, taskId) => { deleted.push(taskId); };
  const progress = { durableJournalTaskIds: {}, invalidatedCandidateTaskIds: {}, discardCandidateTaskIds: {} };
  c.applyConfirmedTaskDeletions_(state, snap, 'round-fast', progress);

  assert.equal(deleted.length, 0, 'G2: a fast tick must issue zero remote deletes');
  assert.equal(Object.keys(state.pendingTaskDeletions).length, 0);
  assert.equal(Object.keys(state.deletionJournal).length, 0);
});

test('G2: a fast tick must not reset an existing two-round deletion confirmation', () => {
  const c = load();
  const state = seededState(c);
  installProviders(c, fullScenario());
  const snap = c.buildSnapshot_(state, Date.now());

  // A pair that already reached 2/2 on a previous full tick, then went quiet.
  state.pendingTaskDeletions.g2 = {
    gId: 'g2', msId: 'm2', missingSide: 'microsoft', gListId: G_LIST, msListId: MS_LIST,
    gUpdated: null, msUpdated: null, firstConfirmedAt: '2026-08-01T00:00:00.000Z',
    lastConfirmedAt: '2026-08-01T00:00:00.000Z', lastRoundId: 'round-full', confirmations: 2
  };
  const progress = { invalidatedCandidateTaskIds: {}, discardCandidateTaskIds: {}, containedMutationFailures: {} };
  c.reconcileMapped_(state, snap, Date.now(), 'round-fast', progress);

  const candidate = state.pendingTaskDeletions.g2;
  assert.ok(candidate, 'the pending candidate must survive a fast tick');
  assert.equal(candidate.confirmations, 2,
    'a fast tick must not clear or demote an existing confirmation');
  assert.equal(progress.invalidatedCandidateTaskIds.g2, undefined,
    'a fast tick must not invalidate the candidate either');
});

test('G1: a fast tick merges a one-sided delta by fetching the counterpart', () => {
  const c = load();
  const state = seededState(c);
  const scenario = fullScenario();
  scenario.googleIncremental = [googleTask(1, '2026-08-02T00:00:00.000Z')];
  const calls = installProviders(c, scenario);

  const snap = c.buildSnapshot_(state, Date.now());

  assert.equal(snap.cadenceMode, 'fast');
  assert.ok(snap.gTasksById.g1, 'the changed Google task must be in the snapshot');
  assert.ok(snap.msTasksById.m1, 'its unchanged Microsoft counterpart must be fetched');
  assert.equal(snap.incrementalPairIds.g1, true, 'the changed pair is the only one reconciled');
  assert.equal(Object.keys(snap.incrementalPairIds).length, 1);
  assert.equal(calls.msSingle, 1, 'exactly one counterpart read');
  assert.equal(calls.googleFull, 0);
  assert.equal(calls.msFull, 0);
});

test('G1: a fast tick seeds the next watermarks without touching persisted state', () => {
  const c = load();
  const state = seededState(c);
  installProviders(c, fullScenario());
  const before = JSON.stringify(state.cadence);

  const snap = c.buildSnapshot_(state, Date.now());

  assert.equal(JSON.stringify(state.cadence), before,
    'buildSnapshot_ must not persist watermarks; only a successful final commit may');
  assert.ok(snap.cadenceWatermarks.googleUpdatedMin[G_LIST]);
  assert.ok(snap.cadenceWatermarks.msDeltaLinks[MS_LIST].indexOf('NEXT') > 0);

  c.commitCadenceWatermarks_(state, snap);
  c.advanceCadenceRound_(state);
  assert.equal(state.cadence.roundCounter, 2);
  assert.ok(state.cadence.msDeltaLinks[MS_LIST].indexOf('NEXT') > 0);
  assert.ok(state.cadence.googleUpdatedMin[G_LIST]);
});

test('G3: an expired Microsoft delta token falls back to a full tick and reseeds', () => {
  const c = load();
  const state = seededState(c);
  const scenario = fullScenario();
  scenario.msDelta = 'gone';
  const calls = installProviders(c, scenario);

  const snap = c.buildSnapshot_(state, Date.now());

  assert.equal(snap.cadenceMode, 'full', 'G3: a 410 must degrade to a full reconciliation tick');
  assert.equal(snap.inventoryComplete, true, 'the full tick restores a complete inventory');
  assert.ok(snap.cadenceWatermarks.msDeltaLinks[MS_LIST],
    'G3: the fallback must seed a fresh deltaLink');
  assert.equal(calls.googleFull, 1);
  assert.equal(calls.msFull, 1);
  assert.equal(Object.keys(state.listFaults.g).length + Object.keys(state.listFaults.ms).length, 0,
    'a 410 delta token must never be recorded as a list fault');
  assert.equal(Object.keys(snap.gTasksById).length, PAIR_COUNT);
  assert.equal(Object.keys(snap.msTasksById).length, PAIR_COUNT);
});

test('G4: the cadence router runs a full tick on every N-th round', () => {
  const c = load();
  const state = seededState(c, { counter: 0 });
  assert.equal(c.cadenceTickMode_(state, { [G_LIST]: true }), 'full', 'bootstrap is always full');

  for (let counter = 1; counter <= 11; counter++) {
    state.cadence.roundCounter = counter;
    const expected = counter % 6 === 0 ? 'full' : 'fast';
    assert.equal(c.cadenceTickMode_(state, { [G_LIST]: true }), expected,
      'counter ' + counter + ' must be ' + expected);
  }
});

test('G4: a missing watermark or an unresolved journal forces a full tick', () => {
  const c = load();
  const noWatermark = seededState(c, { watermarks: false });
  assert.equal(c.cadenceTickMode_(noWatermark, { [G_LIST]: true }), 'full');

  const createBatch = seededState(c);
  createBatch.taskCreateBatch = { batchId: 'b', direction: 'google_to_microsoft', phase: 'PREPARED', items: [] };
  assert.equal(c.cadenceTickMode_(createBatch, { [G_LIST]: true }), 'full');

  const moveJournal = seededState(c);
  moveJournal.taskMoveJournal.g1 = { phase: 'PREPARED', gId: 'g1' };
  assert.equal(c.cadenceTickMode_(moveJournal, { [G_LIST]: true }), 'full');

  const faulted = seededState(c);
  faulted.listFaults.g[G_LIST] = { reason: 'HTTP_404_WHILE_FETCHING_TASKS' };
  assert.equal(c.cadenceTickMode_(faulted, { [G_LIST]: true }), 'full');

  const bootstrapping = seededState(c);
  bootstrapping.bootstrap = { status: 'pending' };
  assert.equal(c.cadenceTickMode_(bootstrapping, { [G_LIST]: true }), 'full');
});

test('G4: a full tick keeps the proven inventory path and seeds both watermarks', () => {
  const c = load();
  const state = seededState(c, { counter: 6 });
  const calls = installProviders(c, fullScenario());

  const snap = c.buildSnapshot_(state, Date.now());

  assert.equal(snap.cadenceMode, 'full');
  assert.equal(snap.inventoryComplete, true, 'G4: the N-th tick reconciles hard deletions');
  assert.equal(snap.listInventoryComplete, true);
  assert.equal(calls.googleFull, 1);
  assert.equal(calls.msFull, 1);
  assert.equal(calls.googleIncremental, 0);
  assert.ok(snap.cadenceWatermarks.googleUpdatedMin[G_LIST]);
  assert.ok(snap.cadenceWatermarks.msDeltaLinks[MS_LIST]);
});

test('watermarks for a removed list pair are dropped on commit', () => {
  const c = load();
  const state = seededState(c);
  state.cadence.msDeltaLinks.ghostList = DELTA_BASE + '?$deltatoken=GHOST';
  state.cadence.googleUpdatedMin.ghostList = '2026-08-01T00:00:00.000Z';
  const snap = { cadenceWatermarks: { googleUpdatedMin: {}, msDeltaLinks: {} } };

  c.commitCadenceWatermarks_(state, snap);

  assert.equal(state.cadence.msDeltaLinks.ghostList, undefined);
  assert.equal(state.cadence.googleUpdatedMin.ghostList, undefined);
  assert.ok(state.cadence.msDeltaLinks[MS_LIST]);
});

test('the state validator accepts cadence and rejects a malformed one', () => {
  const c = load();
  const state = c.newState_();
  c.assertStrictSchema4StateShape_(state);

  state.cadence = { roundCounter: -1, msDeltaLinks: {}, googleUpdatedMin: {} };
  assert.throws(() => c.assertStrictSchema4StateShape_(state), /roundCounter/);

  state.cadence = { roundCounter: 1, msDeltaLinks: {}, googleUpdatedMin: {}, extra: true };
  assert.throws(() => c.assertStrictSchema4StateShape_(state), /unknown field/);

  state.cadence = { roundCounter: 1, msDeltaLinks: { a: 5 }, googleUpdatedMin: {} };
  assert.throws(() => c.assertStrictSchema4StateShape_(state), /must be a string/);
});

/* ------------------------------------------------------------------ */
/* isMsDeltaTokenExpiredError_ must not depend on the message shape.  */
/*                                                                     */
/* Microsoft documents a real expiry as "a 40X-series error with      */
/* error codes such as syncStateNotFound", and providers.gs builds the */
/* message as `HTTP <code>: <text>`.  A 400 therefore yields           */
/* `HTTP 400: ...`, which can never match the `^HTTP 410` fallback --  */
/* so the providerCode branch is the only detector for the shape that  */
/* actually occurs in production.                                      */
/* ------------------------------------------------------------------ */

function deltaError(fields) {
  const e = new Error(fields.message || '');
  if ('httpStatus' in fields) e.httpStatus = fields.httpStatus;
  if ('providerCode' in fields) e.providerCode = fields.providerCode;
  return e;
}

test('detector: the real Graph expiry shape (400 + syncStateNotFound) is recognised', () => {
  const c = load();
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 400,
    providerCode: 'syncStateNotFound',
    message: 'HTTP 400: The sync state generation is not found.'
  })), true);
});

test('detector: the providerCode match is case-insensitive', () => {
  const c = load();
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 400,
    providerCode: 'SyncStateNotFound',
    message: 'HTTP 400: The sync state generation is not found.'
  })), true);
});

test('detector: httpStatus 410 alone is recognised without a matching message', () => {
  const c = load();
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 410,
    message: 'delta rejected by the service'
  })), true);
});

test('detector: an unrelated 400 or 404 is never treated as an expired token', () => {
  const c = load();
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 400, providerCode: 'invalidRequest', message: 'HTTP 400: bad request'
  })), false);
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 404, providerCode: 'itemNotFound', message: 'HTTP 404: gone'
  })), false);
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({ message: 'HTTP 500: upstream' })), false);
  assert.equal(c.isMsDeltaTokenExpiredError_(null), false);
});

test('detector: the live-census rejection shape (400 + BadRequest + Badly formed token) degrades', () => {
  const c = load();
  // Measured on 2026-12-08 against a real stored token: flipping the tail,
  // truncating it, or replacing it with a garbage string all produced exactly
  // this shape, and the round hard-failed on every later round because the
  // rejected token stayed in state.
  ['HTTP 400: Badly formed token.', 'HTTP 400: badly formed token',
   'HTTP 400: Badly  formed token.'].forEach((message) => {
    assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
      httpStatus: 400, providerCode: 'BadRequest', message
    })), true, 'an unusable token must degrade to a full tick: ' + message);
  });
});

test('detector: other token-rejection wordings Graph may use also degrade', () => {
  const c = load();
  ['HTTP 400: Invalid delta token.',
   'HTTP 400: The delta token is expired.',
   'HTTP 400: Delta token not found.'].forEach((message) => {
    assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
      httpStatus: 400, providerCode: 'BadRequest', message
    })), true, 'must degrade: ' + message);
  });
});

test('detector: a token-rejection message degrades regardless of providerCode or status', () => {
  const c = load();
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 400, message: 'HTTP 400: Badly formed token.'
  })), true);
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    message: 'Badly formed token.'
  })), true);
});

test('getMsTasksDelta_ wraps the live-census rejection shape as CADENCE_DELTA_TOKEN_EXPIRED', () => {
  const c = load();
  c.graphFetch_ = () => {
    throw deltaError({
      httpStatus: 400,
      providerCode: 'BadRequest',
      message: 'HTTP 400: Badly formed token.'
    });
  };
  assert.throws(
    () => c.getMsTasksDelta_(MS_LIST, DELTA_BASE + '?$deltatoken=FLIPPED'),
    (err) => {
      assert.equal(err.message.startsWith('CADENCE_DELTA_TOKEN_EXPIRED'), true,
        'a rejected token must be routable to the full-tick fallback');
      assert.equal(err.httpStatus, 400, 'the original status is preserved for the caller');
      return true;
    }
  );
});

test('detector: a genuine provider fault is still not mistaken for a token problem', () => {
  const c = load();
  // Widening the detector must not swallow real failures: a quota, permission
  // or server fault is not an unusable token and must keep failing loudly.
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 403, providerCode: 'Forbidden', message: 'HTTP 403: insufficient privileges'
  })), false);
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 429, message: 'HTTP 429: throttled'
  })), false);
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 400, providerCode: 'invalidRequest',
    message: 'HTTP 400: the request is malformed'
  })), false);
  assert.equal(c.isMsDeltaTokenExpiredError_(deltaError({
    httpStatus: 400, message: 'HTTP 400: token is fine but the body is wrong'
  })), false, 'the word "token" alone must not trigger the fallback');
});

test('getMsTasksDelta_ wraps the real expiry shape as CADENCE_DELTA_TOKEN_EXPIRED', () => {
  const c = load();
  c.graphFetch_ = () => {
    throw deltaError({
      httpStatus: 400,
      providerCode: 'syncStateNotFound',
      message: 'HTTP 400: The sync state generation is not found.'
    });
  };
  assert.throws(
    () => c.getMsTasksDelta_(MS_LIST, DELTA_BASE + '?$deltatoken=OLD'),
    (err) => {
      assert.equal(err.message.startsWith('CADENCE_DELTA_TOKEN_EXPIRED'), true,
        'the real expiry shape must degrade, not propagate as a hard error');
      assert.equal(err.httpStatus, 400, 'the original status is preserved for the caller');
      return true;
    }
  );
});
