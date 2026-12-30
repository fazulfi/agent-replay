import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  makeWorkspace,
  openStore,
  sha256,
  useTestKey,
  writeFile,
} from './helpers.mjs';

function changedPaths(changes) {
  return changes.map((change) => (typeof change === 'string' ? change : change.path));
}

test('begin, checkpoint, status, diff, and restore form a complete timeline', async (t) => {
  const context = await makeWorkspace(t);
  useTestKey(t);
  const appPath = path.join(context.workspace, 'src', 'app.js');
  const readmePath = path.join(context.workspace, 'README.md');
  const before = 'export const answer = 41;\n';
  const after = 'export const answer = 42;\n';
  await writeFile(appPath, before);
  await writeFile(readmePath, 'demo\n');

  const store = await openStore(t, context, { omitKey: true });
  const begun = await store.begin({ sessionId: 'integration-session', idempotencyKey: 'integration-begin' });
  assert.equal(begun.status, 'recording');
  assert.equal(typeof begun.runId, 'string');
  assert.equal(typeof begun.snapshotId, 'string');
  assert.equal(typeof begun.sequence, 'number');

  await writeFile(appPath, after);
  await writeFile(path.join(context.workspace, 'src', 'util.js'), 'export const enabled = true;\n');
  await fs.rm(readmePath);
  const checked = await store.checkpoint({ runId: begun.runId, idempotencyKey: 'integration-checkpoint' });
  assert.equal(checked.status, 'checkpointed');
  assert.equal(checked.runId, begun.runId);
  assert.ok(checked.sequence > begun.sequence);
  assert.ok(changedPaths(checked.changes).includes('src/app.js'));
  assert.ok(changedPaths(checked.changes).includes('src/util.js'));
  assert.ok(changedPaths(checked.changes).includes('README.md'));

  const status = await store.status();
  assert.equal(status.workspace, context.workspace);
  assert.equal(status.integrity, 'ok');
  assert.equal(status.lastSequence, checked.sequence);
  assert.ok(status.runs.some((run) => run.runId === begun.runId && run.status === 'checkpointed'));

  const diff = await store.diff({ snapshotId: checked.snapshotId, path: 'src/app.js' });
  assert.equal(diff.path, 'src/app.js');
  assert.equal(diff.before, before);
  assert.equal(diff.after, after);
  assert.match(diff.unified, /-export const answer = 41;/);
  assert.match(diff.unified, /\+export const answer = 42;/);
  assert.equal(diff.restorable, true);
  assert.equal(diff.expectedCurrentHash, sha256(after));
  assert.equal(diff.currentHash, sha256(after));

  const restored = await store.restore({
    snapshotId: checked.snapshotId,
    path: 'src/app.js',
    expectedCurrentHash: diff.expectedCurrentHash,
    idempotencyKey: 'integration-restore',
  });
  assert.equal(restored.status, 'restored');
  assert.equal(restored.path, 'src/app.js');
  assert.equal(restored.hash, sha256(before));
  assert.equal(typeof restored.checkpointId, 'string');
  assert.ok(restored.sequence > checked.sequence);
  assert.equal(await fs.readFile(appPath, 'utf8'), before);

  const restoredDiff = await store.diff({ snapshotId: checked.snapshotId, path: 'src/app.js' });
  assert.equal(restoredDiff.currentHash, sha256(before));
  assert.equal(restoredDiff.expectedCurrentHash, sha256(after));

  const second = await store.begin({ sessionId: 'integration-session-2', idempotencyKey: 'integration-begin-2' });
  await writeFile(appPath, 'export const answer = 43;\n');
  const secondCheckpoint = await store.checkpoint({ runId: second.runId, idempotencyKey: 'integration-checkpoint-2' });
  const timeline = await store.status();
  assert.ok(secondCheckpoint.sequence > restored.sequence);
  assert.equal(timeline.runs.length, 2);
  assert.equal(timeline.lastSequence, secondCheckpoint.sequence);
});

test('AGENT_REPLAY_KEY is used when the caller omits the key option', async (t) => {
  const context = await makeWorkspace(t);
  useTestKey(t);
  await writeFile(path.join(context.workspace, 'key-test.txt'), 'encrypted with the test override\n');

  const store = await openStore(t, context, { omitKey: true });
  const begun = await store.begin({ sessionId: 'key-session', idempotencyKey: 'key-begin' });
  const checked = await store.checkpoint({ runId: begun.runId, idempotencyKey: 'key-checkpoint' });
  const diff = await store.diff({ snapshotId: checked.snapshotId, path: 'key-test.txt' });

  assert.equal(diff.after, 'encrypted with the test override\n');
  assert.equal((await store.status()).integrity, 'ok');
});
