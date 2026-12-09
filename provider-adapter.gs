/* v2.0 — provider abstraction layer.
 *
 * Every call the engine makes on the core task/list surface goes through one
 * interface keyed by side, so a third leg (a CalDAV VTODO provider, planned
 * for 2.1) is added by implementing one adapter instead of editing every
 * caller.  This file changes no behavior: each method delegates by name to
 * the existing provider function at call time, which keeps the established
 * implementations — and every test that stubs them — authoritative.
 *
 * Scope boundary.  The core interface covers only what both legs actually
 * have: task read / list / create / update / delete, list enumerate / create
 * / delete, and the change feed.  Capability-specific helpers (Microsoft
 * checklist items, attachments and linked resources; Google child-task
 * subtask writes) stay direct calls, because the other leg has no counterpart
 * and folding them in here would invent an abstraction the providers do not
 * share.
 *
 * The change feed is the pluggable seam.  providerReadChanges_ returns
 * { items, removedIds, watermark } for every side: Google reads `updatedMin`
 * and reports soft-deleted tasks as removedIds, Microsoft reads Graph
 * `/delta` and reports `@removed` entries.  A CalDAV leg supplies a
 * sync-token reader with the same shape and nothing above it changes.
 *
 * Watermark persistence stays in cadence.gs: the delta *source* is pluggable
 * here, the stored per-provider tables are not part of this interface.
 */

/* Canonical side ids.  Callers may pass the short forms the engine already
 * uses ('g' / 'ms'); anything else is refused rather than silently treated as
 * a provider, because a typo must never resolve to the wrong remote. */
function normalizeProviderSide_(side) {
  if (side === 'google' || side === 'g') return 'google';
  if (side === 'microsoft' || side === 'ms') return 'microsoft';
  throw new Error('PROVIDER_UNKNOWN_SIDE: ' + String(side));
}

function providerAdapter_(side) {
  return normalizeProviderSide_(side) === 'google'
    ? googleProviderAdapter_()
    : microsoftProviderAdapter_();
}

function googleProviderAdapter_() {
  return {
    side: 'google',
    getLists: function() { return getGLists_(); },
    getDefaultList: function() { return getGDefaultList_(); },
    getTasks: function(listId) { return getGTasks_(listId); },
    getTask: function(listId, taskId) { return getGTask_(listId, taskId); },
    createTask: function(listId, payload) { return createGTask_(listId, payload); },
    updateTask: function(listId, taskId, payload) { return updateGTask_(listId, taskId, payload); },
    deleteTask: function(listId, taskId) { return deleteGTask_(listId, taskId); },
    createList: function(displayName) { return createGList_(displayName); },
    deleteList: function(listId) { return deleteGList_(listId); },
    readChanges: function(listId, watermark, options) {
      return googleProviderReadChanges_(listId, watermark, options);
    },
    seedWatermark: function(listId, options) {
      return nextGoogleIncrementalWatermark_(options && options.startedAt);
    }
  };
}

function microsoftProviderAdapter_() {
  return {
    side: 'microsoft',
    getLists: function() { return getMsLists_(); },
    /* Microsoft To Do exposes no default-list endpoint this engine uses, so
     * the capability is refused explicitly.  Returning undefined would let a
     * caller treat "no default list" as "default list is gone". */
    getDefaultList: function() {
      throw new Error('PROVIDER_CAPABILITY_UNSUPPORTED: microsoft has no default-list endpoint');
    },
    getTasks: function(listId, options) { return getMsTasks_(listId, options); },
    getTask: function(listId, taskId) { return getMsTask_(listId, taskId); },
    createTask: function(listId, payload) { return createMsTask_(listId, payload); },
    updateTask: function(listId, taskId, payload) { return updateMsTask_(listId, taskId, payload); },
    deleteTask: function(listId, taskId) { return deleteMsTask_(listId, taskId); },
    createList: function(displayName) { return createMsList_(displayName); },
    deleteList: function(listId) { return deleteMsList_(listId); },
    readChanges: function(listId, watermark) {
      return microsoftProviderReadChanges_(listId, watermark);
    },
    seedWatermark: function(listId) { return seedMsDeltaLink_(listId); }
  };
}

/* Google Tasks has no hard-delete tombstone: a removed task surfaces as a
 * soft-deleted row inside the `updatedMin` window.  It is reported through
 * removedIds so both legs answer the change feed with one shape. */
function googleProviderReadChanges_(listId, watermark, options) {
  const tasks = getGTasksIncremental_(listId, watermark) || [];
  const items = [];
  const removedIds = [];
  tasks.forEach(function(task) {
    if (!task || !task.id) return;
    if (task.deleted === true) {
      removedIds.push(String(task.id));
      return;
    }
    items.push(task);
  });
  return {
    items: items,
    removedIds: removedIds,
    watermark: nextGoogleIncrementalWatermark_(options && options.startedAt)
  };
}

/* A rejected delta token still propagates CADENCE_DELTA_TOKEN_EXPIRED
 * untouched: the cadence router owns the fallback to a full tick. */
function microsoftProviderReadChanges_(listId, watermark) {
  const delta = getMsTasksDelta_(listId, watermark);
  return {
    items: delta.items,
    removedIds: delta.removedIds,
    watermark: delta.deltaLink
  };
}

/* Flat helpers.  Call sites read better with these than with a chained
 * adapter lookup, and they are the only place a side is named. */
function providerGetLists_(side) {
  return providerAdapter_(side).getLists();
}

function providerGetDefaultList_(side) {
  return providerAdapter_(side).getDefaultList();
}

function providerGetTasks_(side, listId, options) {
  return providerAdapter_(side).getTasks(listId, options);
}

function providerGetTask_(side, listId, taskId) {
  return providerAdapter_(side).getTask(listId, taskId);
}

function providerCreateTask_(side, listId, payload) {
  return providerAdapter_(side).createTask(listId, payload);
}

function providerUpdateTask_(side, listId, taskId, payload) {
  return providerAdapter_(side).updateTask(listId, taskId, payload);
}

function providerDeleteTask_(side, listId, taskId) {
  return providerAdapter_(side).deleteTask(listId, taskId);
}

function providerCreateList_(side, displayName) {
  return providerAdapter_(side).createList(displayName);
}

function providerDeleteList_(side, listId) {
  return providerAdapter_(side).deleteList(listId);
}

function providerReadChanges_(side, listId, watermark, options) {
  return providerAdapter_(side).readChanges(listId, watermark, options);
}

function providerSeedWatermark_(side, listId, options) {
  return providerAdapter_(side).seedWatermark(listId, options);
}
