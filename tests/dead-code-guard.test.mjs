import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 1.5.0 engine cleanup.  Every symbol below was defined but never referenced by
// the engine, the test suite, the packaging scripts or the desktop companion, so
// it was deleted without any behavior change.  The guard fails as soon as one of
// them is re-introduced by a merge from an older branch, because a restored
// helper with no caller is exactly the dead code this release removed.
//
// A symbol is retired only while nothing references it.  To bring one back
// legitimately, add the caller in the same change and drop the name from here.
const RETIRED_SYMBOLS = [
  // auth.gs
  'personalMicrosoftVerificationPresent_',
  // field-merge.gs
  'ordinaryCanonicalDueFromMicrosoft_',
  // lifecycle.gs
  'epoch_',
  'markDeletionJournalInventoryBlocked_',
  'restoreTaskDeletionState_',
  'recurrenceTaskDueDate_',
  // operations.gs
  'safeResetSyncState_',
  // providers.gs
  'dateOnly_',
  // resource-projection.gs
  'resourceHeading_',
  'RESOURCE_HEADING_',
  // subtask-classification.gs
  'subtaskClassificationReservedRecord_',
  'subtaskClassifyCandidates_',
  // subtask-sync.gs
  'processSubtasks_',
  'syncSubtasks_',
  // time-bridge.gs
  'timeBridgeMsMatchesTarget_',
  // globals.gs
  'TIME_BRIDGE_DEAD_LETTER_EVENT_DELETIONS_MAX',
  'TIME_BRIDGE_EVENT_DELETION_TTL_MS'
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RETIRED_PATTERN = new RegExp(
  '(?<![\\w$])(' + RETIRED_SYMBOLS.map(escapeRegExp).join('|') + ')(?![\\w$])');

test('retired engine symbols stay removed from every source file', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const sources = readdirSync(root).filter((name) => name.endsWith('.gs'));
  assert.ok(sources.length >= 18, 'engine sources are present');

  const hits = [];
  sources.forEach((name) => {
    readFileSync(join(root, name), 'utf8').split('\n').forEach((line, index) => {
      const match = RETIRED_PATTERN.exec(line);
      if (match) hits.push(name + ':' + (index + 1) + ' ' + match[1]);
    });
  });

  assert.deepEqual(hits, [], 'retired symbols must not be re-introduced without a caller');
});
