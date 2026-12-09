import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGasFilesInContext } from './gas-loader.mjs';

// v2.0 — provider abstraction layer.
//
// The load-bearing property is not "there is an interface" but "no engine path
// reaches a provider except through it".  The last test enforces that
// structurally; the rest pin the two things a third leg (CalDAV, 2.1) has to
// match: late-bound delegation, and one change-feed shape.

const CORE_METHODS = [
  'getLists', 'getDefaultList', 'getTasks', 'getTask',
  'createTask', 'updateTask', 'deleteTask',
  'createList', 'deleteList',
  'readChanges', 'seedWatermark'
];

// Every provider function the core interface covers.  A direct call to one of
// these from an engine file is a path that bypasses the adapter.
const CORE_PROVIDER_FUNCTIONS = [
  'getGLists_', 'getGDefaultList_', 'getGList_', 'getGTasks_', 'getGTask_',
  'getMsLists_', 'getMsList_', 'getMsTasks_', 'getMsTask_',
  'createGList_', 'deleteGList_', 'createMsList_', 'deleteMsList_',
  'createGTask_', 'updateGTask_', 'deleteGTask_',
  'createMsTask_', 'updateMsTask_', 'deleteMsTask_'
];

// The two change-feed implementations stay in cadence.gs next to the watermark
// policy they serve; the adapter owns the seam, not their storage.
const CADENCE_CHANGE_FEED_FUNCTIONS = ['getGTasksIncremental_', 'getMsTasksDelta_', 'seedMsDeltaLink_'];

function load() {
  const c = vm.createContext({ console: { log() {}, warn() {}, error() {} } });
  runGasFilesInContext(c);
  return c;
}

function overlapMs(c) {
  return vm.runInContext('INCREMENTAL_UPDATED_MIN_OVERLAP_MS', c);
}

test('both adapters expose the same core interface', () => {
  const c = load();
  const google = c.providerAdapter_('google');
  const microsoft = c.providerAdapter_('microsoft');

  assert.equal(google.side, 'google');
  assert.equal(microsoft.side, 'microsoft');
  assert.deepEqual(Object.keys(google).sort(), ['side'].concat(CORE_METHODS).sort());
  assert.deepEqual(Object.keys(microsoft).sort(), Object.keys(google).sort());
  CORE_METHODS.forEach((method) => {
    assert.equal(typeof google[method], 'function', 'google.' + method + ' must be callable');
    assert.equal(typeof microsoft[method], 'function', 'microsoft.' + method + ' must be callable');
  });
});

test('delegation is late-bound, so a stub installed after load is the one called', () => {
  const c = load();
  const calls = [];
  c.getGTask_ = (listId, taskId) => { calls.push(['g-get', listId, taskId]); return { id: taskId }; };
  c.getMsTask_ = (listId, taskId) => { calls.push(['ms-get', listId, taskId]); return { id: taskId }; };
  c.updateMsTask_ = (listId, taskId, payload) => {
    calls.push(['ms-update', listId, taskId, payload]);
    return { id: taskId };
  };
  c.getMsTasks_ = (listId, options) => { calls.push(['ms-list', listId, options]); return [{ id: 'm1' }]; };

  assert.deepEqual(c.providerGetTask_('google', 'gl', 'gt'), { id: 'gt' });
  assert.deepEqual(c.providerGetTask_('microsoft', 'ml', 'mt'), { id: 'mt' });
  assert.deepEqual(c.providerUpdateTask_('microsoft', 'ml', 'mt', { title: 'x' }), { id: 'mt' });
  assert.deepEqual(c.providerGetTasks_('microsoft', 'ml', { includeMoveExtension: true }), [{ id: 'm1' }]);
  assert.deepEqual(calls, [
    ['g-get', 'gl', 'gt'],
    ['ms-get', 'ml', 'mt'],
    ['ms-update', 'ml', 'mt', { title: 'x' }],
    ['ms-list', 'ml', { includeMoveExtension: true }]
  ]);
});

test('short side ids resolve and an unknown side is refused', () => {
  const c = load();
  assert.equal(c.normalizeProviderSide_('google'), 'google');
  assert.equal(c.normalizeProviderSide_('g'), 'google');
  assert.equal(c.normalizeProviderSide_('microsoft'), 'microsoft');
  assert.equal(c.normalizeProviderSide_('ms'), 'microsoft');
  assert.throws(() => c.normalizeProviderSide_('dropbox'), /PROVIDER_UNKNOWN_SIDE/);
  // A typo must fail before any provider call, not after.
  let providerCalls = 0;
  c.getGTask_ = () => { providerCalls += 1; return {}; };
  c.getMsTask_ = () => { providerCalls += 1; return {}; };
  assert.throws(() => c.providerGetTask_('dropbox', 'l', 't'), /PROVIDER_UNKNOWN_SIDE/);
  assert.equal(providerCalls, 0, 'an unknown side must not reach a provider');
});

test('the change feed answers with one shape for both legs', () => {
  const c = load();
  const startedAt = Date.parse('2026-08-01T00:00:00.000Z');
  c.getGTasksIncremental_ = () => ([
    { id: 'g1', title: 'kept' },
    { id: 'g2', deleted: true },
    { id: '', title: 'malformed' },
    null
  ]);

  const google = c.providerReadChanges_('google', 'gl', '2026-07-01T00:00:00.000Z', { startedAt });
  // Array.from re-homes the vm-realm arrays so deepStrictEqual compares values.
  assert.deepEqual(Array.from(google.items, (task) => task.id), ['g1']);
  assert.deepEqual(Array.from(google.removedIds), ['g2'],
    'a soft-deleted Google row is a removal, not an item');
  assert.equal(google.watermark, new Date(startedAt - overlapMs(c)).toISOString());

  c.getMsTasksDelta_ = () => ({
    items: [{ id: 'm1' }],
    removedIds: ['m9'],
    deltaLink: 'https://graph.microsoft.com/v1.0/me/todo/lists/ml/tasks/delta?$deltatoken=NEXT'
  });
  const microsoft = c.providerReadChanges_('microsoft', 'ml', 'https://delta/PREV', { startedAt });
  assert.deepEqual(Array.from(microsoft.items, (task) => task.id), ['m1']);
  assert.deepEqual(Array.from(microsoft.removedIds), ['m9']);
  assert.equal(microsoft.watermark,
    'https://graph.microsoft.com/v1.0/me/todo/lists/ml/tasks/delta?$deltatoken=NEXT');
  assert.deepEqual(Object.keys(google).sort(), Object.keys(microsoft).sort(),
    'a third leg must be able to satisfy the same contract');
});

test('an expired Microsoft delta token propagates through the adapter untouched', () => {
  const c = load();
  c.getMsTasksDelta_ = () => {
    const error = new Error('CADENCE_DELTA_TOKEN_EXPIRED: HTTP 410');
    error.httpStatus = 410;
    throw error;
  };
  // The cadence router owns the fallback to a full tick; the adapter must not
  // swallow, translate or downgrade the signal.
  assert.throws(() => c.providerReadChanges_('microsoft', 'ml', 'https://delta/PREV', {}),
    /CADENCE_DELTA_TOKEN_EXPIRED/);
});

test('seeding a watermark goes through the adapter for both legs', () => {
  const c = load();
  const startedAt = Date.parse('2026-08-01T00:00:00.000Z');
  let tokenlessCalls = 0;
  c.getMsTasksDelta_ = (listId, deltaLink) => {
    if (deltaLink === null) tokenlessCalls += 1;
    return { items: [], removedIds: [], deltaLink: 'https://delta/SEED' };
  };

  assert.equal(c.providerSeedWatermark_('google', 'gl', { startedAt }),
    new Date(startedAt - overlapMs(c)).toISOString());
  assert.equal(c.providerSeedWatermark_('microsoft', 'ml', { startedAt }), 'https://delta/SEED');
  assert.equal(tokenlessCalls, 1, 'the Microsoft seed must be a tokenless delta call');
});

test('the Microsoft default-list capability is refused instead of returning undefined', () => {
  const c = load();
  c.getGDefaultList_ = () => ({ id: 'g-default' });
  assert.deepEqual(c.providerGetDefaultList_('google'), { id: 'g-default' });
  // Silently returning undefined would let a caller read "no default list" as
  // "the default list is gone".
  assert.throws(() => c.providerGetDefaultList_('microsoft'), /PROVIDER_CAPABILITY_UNSUPPORTED/);
});

test('no engine file reaches a core provider function outside the adapter', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const sources = readdirSync(root).filter((name) => name.endsWith('.gs'));
  const core = new Set(CORE_PROVIDER_FUNCTIONS.concat(CADENCE_CHANGE_FEED_FUNCTIONS));
  const hits = [];

  sources.forEach((name) => {
    if (name === 'providers.gs' || name === 'provider-adapter.gs') return;
    readFileSync(join(root, name), 'utf8').split('\n').forEach((line, index) => {
      for (const match of line.matchAll(/(?<![\w$])([A-Za-z_$][\w$]*)\(/g)) {
        const symbol = match[1];
        if (!core.has(symbol)) continue;
        // cadence.gs keeps the two change-feed implementations; everything else
        // must go through provider-adapter.gs.
        if (name === 'cadence.gs' && CADENCE_CHANGE_FEED_FUNCTIONS.includes(symbol)) continue;
        hits.push(name + ':' + (index + 1) + ' ' + symbol);
      }
    });
  });

  assert.deepEqual(hits, [], 'core provider calls must go through provider-adapter.gs');
});
