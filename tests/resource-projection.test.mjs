import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { gzipSync, gunzipSync } from 'node:zlib';
import { runGasFilesInContext } from './gas-loader.mjs';

function blob(data) {
  const bytes = Buffer.from(typeof data === 'string' ? data : data || []);
  return { getBytes: () => Array.from(bytes), getDataAsString: () => bytes.toString('utf8') };
}

function load() {
  const script = { values: {}, getProperty(k) { return Object.hasOwn(this.values, k) ? this.values[k] : null; }, setProperty(k, v) { this.values[k] = String(v); }, deleteProperty(k) { delete this.values[k]; } };
  const user = { values: {}, getProperty(k) { return Object.hasOwn(this.values, k) ? this.values[k] : null; }, setProperty(k, v) { this.values[k] = String(v); }, deleteProperty(k) { delete this.values[k]; } };
  const c = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    PropertiesService: { getScriptProperties: () => script, getUserProperties: () => user },
    Session: { getScriptTimeZone: () => 'UTC' },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      Charset: { UTF_8: 'UTF-8' },
      newBlob: blob,
      gzip: (b) => blob(gzipSync(Buffer.from(b.getBytes()))),
      ungzip: (b) => blob(gunzipSync(Buffer.from(b.getBytes()))),
      base64Encode: (d) => Buffer.from(typeof d === 'string' ? d : d).toString('base64'),
      base64Decode: (d) => Array.from(Buffer.from(d, 'base64')),
      computeDigest: (_a, d) => Array.from(createHash('sha256').update(d, 'utf8').digest()),
      formatDate: () => '2026-08-21',
      sleep() {}
    }
  });
  runGasFilesInContext(c);
  return { c, script };
}

test('managed resource block is stripped before notes fingerprint and merge', () => {
  const { c } = load();
  const block = [
    '--- tasks-todo-sync ---',
    'Microsoft To Do links',
    '- Example',
    '  https://example.invalid/file',
    '--- tasks-todo-sync end ---'
  ].join('\n');
  const fp = c.managedBlockFingerprint_(block);
  const parsed = c.parseManagedResourceBlock_('User note\n\n' + block, fp, null);
  assert.equal(parsed.status, 'OWNED');
  assert.equal(parsed.canonicalUserNotes, 'User note');
  const rec = { res: { gBlockFp: fp } };
  const proj = c.ordinaryProjectGoogle_({ title: 'T', notes: 'User note\n\n' + block, status: 'needsAction' }, rec);
  const plain = c.ordinaryProjectGoogle_({ title: 'T', notes: 'User note', status: 'needsAction' }, {});
  assert.equal(proj.notes, plain.notes);
  assert.equal(c.ordinaryFieldFp_(proj, 'notes'), c.ordinaryFieldFp_(plain, 'notes'));
});

test('a stale native linkedResources property cannot create native linkedResources', () => {
  const { c, script } = load();
  script.setProperty('SYNC_ENABLE_NATIVE_LINKED_RESOURCES', 'true');
  const safety = c.getSafetyConfig_();
  assert.equal(safety.enableNativeLinkedResources, undefined);
  assert.equal(typeof c.createMsLinkedResourceNoRetry_, 'undefined');
  const gTask = {
    id: 'g-task', title: 'Same', notes: 'note', status: 'needsAction',
    links: [{ type: 'email', description: 'Mail', link: 'https://mail.google.com/x' }]
  };
  const msTask = {
    id: 'ms-task', title: 'Same', body: { contentType: 'text', content: 'note' },
    status: 'notStarted', linkedResources: []
  };
  const rec = { msId: 'ms-task', gListId: 'g-list', msListId: 'ms-list' };
  const plan = c.planResourceProjection_(gTask, msTask, rec, safety, 'note', 'note');
  assert.equal(plan.nativeCreate, false);
  assert.equal(plan.writeMicrosoft, true);
  assert.equal(plan.microsoftBody.content.includes('--- tasks-todo-sync ---'), true);
  // The retired create path emitted this diagnostic; a resurrected branch must fail here.
  assert.equal(plan.diagnostic.indexOf('NATIVE_LINKED_RESOURCE_CREATE_SKIPPED'), -1);
});

test('MS linkedResources observation opens the M->G branch; unobserved stays closed', () => {
  const { c } = load();
  const gTask = {
    id: 'g-task', title: 'Same', notes: 'note', status: 'needsAction'
  };
  const msTask = {
    id: 'ms-task', title: 'Same', body: { contentType: 'text', content: 'note' },
    status: 'notStarted'
  };
  const rec = { msId: 'ms-task', gListId: 'g-list', msListId: 'ms-list' };
  // Unobserved (no observation arg): M->G branch closed, same as before the wiring.
  const closed = c.planResourceProjection_(gTask, msTask, rec, {}, 'note', 'note');
  assert.ok(closed.diagnostic.indexOf('INCOMPLETE_MICROSOFT_RESOURCE_OBSERVATION') >= 0);
  assert.equal(closed.writeGoogle, false);
  // Observed with one link: the managed block is planned onto the Google notes.
  const observed = c.planResourceProjection_(gTask, msTask, rec, {}, 'note', 'note',
    { kind: 'OBSERVED_COMPLETE', items: [{ id: 'lr-1', displayName: 'https://example.com/doc', webUrl: 'https://example.com/doc' }] });
  assert.equal(observed.diagnostic.indexOf('INCOMPLETE_MICROSOFT_RESOURCE_OBSERVATION'), -1);
  assert.equal(observed.writeGoogle, true);
  assert.match(observed.googleNotes, /--- tasks-todo-sync ---/);
  assert.match(observed.googleNotes, /https:\/\/example\.com\/doc/);
  // Observed-but-empty: a real empty set, projects an empty (or unchanged) block, not the gate.
  const empty = c.planResourceProjection_(gTask, msTask, rec, {}, 'note', 'note',
    { kind: 'OBSERVED_COMPLETE', items: [] });
  assert.equal(empty.diagnostic.indexOf('INCOMPLETE_MICROSOFT_RESOURCE_OBSERVATION'), -1);
});

test('removing every Google link clears the managed block instead of leaving it behind', () => {
  const { c } = load();
  const block = [
    '--- tasks-todo-sync ---',
    'Google links',
    '- Mail',
    '  https://mail.google.com/x',
    '--- tasks-todo-sync end ---'
  ].join('\n');
  const fp = c.managedBlockFingerprint_(block);
  const gTask = { id: 'g-task', title: 'Same', notes: 'note', status: 'needsAction' };
  const msTask = {
    id: 'ms-task', title: 'Same',
    body: { contentType: 'text', content: 'note\n\n' + block },
    status: 'notStarted'
  };
  const rec = { msId: 'ms-task', gListId: 'g-list', msListId: 'ms-list', res: { msBlockFp: fp } };
  const plan = c.planResourceProjection_(gTask, msTask, rec, {}, 'note', 'note');
  assert.equal(plan.writeMicrosoft, true, 'an emptied link set must rewrite the Microsoft notes');
  assert.equal(plan.microsoftBody.content.includes('--- tasks-todo-sync ---'), false,
    'the stale block must be cleared, not left behind (§3.16)');
  assert.equal(plan.microsoftBody.content, 'note');
  // Converges: once the block is gone the next pass plans no write at all.
  const after = { id: 'ms-task', title: 'Same', body: { contentType: 'text', content: 'note' }, status: 'notStarted' };
  const second = c.planResourceProjection_(gTask, after, rec, {}, 'note', 'note');
  assert.equal(second.writeMicrosoft, false);
});

test('malformed managed block fails closed and does not merge notes', () => {
  const { c } = load();
  const parsed = c.parseManagedResourceBlock_(
    '--- tasks-todo-sync ---\nbroken',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    null
  );
  assert.equal(parsed.status, 'RESOURCE_BLOCK_MALFORMED');
  const notes = c.ordinaryUserNotesFromGoogle_({ notes: '--- tasks-todo-sync ---\nbroken' }, {
    res: { gBlockFp: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }
  });
  assert.equal(notes.ok, false);
});

test('the safety config carries no native linked resources field', () => {
  const { c } = load();
  assert.equal(c.getSafetyConfig_().enableNativeLinkedResources, undefined);
});

test('a retired knob error code is classified as UNCLASSIFIED, never as itself', () => {
  const { c } = load();
  // A knob that no longer exists must not be named in the classifier: keeping a
  // dead code there makes the retired knob look alive in every warning surface.
  assert.equal(c.boundedSafetyConfigIssue_(new Error('SYNC_NATIVE_LINKED_RESOURCES_FLAG_INVALID: x')),
    'SAFETY_CONFIGURATION_INVALID:UNCLASSIFIED');
  // A live knob error code still classifies as itself.
  assert.equal(c.boundedSafetyConfigIssue_(new Error('SYNC_TIME_BADGE_FLAG_INVALID: x')),
    'SAFETY_CONFIGURATION_INVALID:SYNC_TIME_BADGE_FLAG_INVALID');
});

test('Style A: resource block renders clean [Tag] Title without category headers or bullet lists', () => {
  const { c } = load();
  const gTask = {
    id: 'g1', title: 'Task', notes: 'My note', status: 'needsAction',
    links: [
      { type: 'email', description: '恭喜加入鉅亨買基金！立即登入挑選你的第一檔基金', link: 'https://mail.google.com/x' }
    ]
  };
  const msTask = {
    id: 'm1', title: 'Task', body: { contentType: 'text', content: 'My note' }, status: 'notStarted'
  };
  const rec = { msId: 'm1', gListId: 'gl', msListId: 'ml' };
  const plan = c.planResourceProjection_(gTask, msTask, rec, {}, 'My note', 'My note');
  assert.equal(plan.writeMicrosoft, true);
  const expectedBlock = [
    '--- tasks-todo-sync ---',
    '[Gmail] 恭喜加入鉅亨買基金！立即登入挑選你的第一檔基金',
    '--- tasks-todo-sync end ---'
  ].join('\n');
  assert.equal(plan.microsoftBody.content, 'My note\n\n' + expectedBlock);
});
