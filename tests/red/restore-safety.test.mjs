import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  assertRejectsCode,
  createFixture,
  findFiles,
  makeWorkspace,
  treeHashes,
} from '../helpers.mjs';

test('restore leaves the original file untouched when the safety checkpoint fails', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const safetyPath = path.join(context.dataDir, 'safety');
  await fs.rm(safetyPath, { recursive: true, force: true });
  await fs.writeFile(safetyPath, 'safety directory blocked by test');

  await assertRejectsCode(
    fixture.store.restore({
      snapshotId: fixture.checked.snapshotId,
      path: fixture.relativePath,
      expectedCurrentHash: fixture.diff.expectedCurrentHash,
      idempotencyKey: 'safety-failure',
    }),
    'STORAGE_ERROR',
  );

  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.after);
});

test('restore rejects an external edit and preserves the external content', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  await fs.writeFile(fixture.target, 'external edit\n');

  const conflictedDiff = await fixture.store.diff({
    snapshotId: fixture.checked.snapshotId,
    path: fixture.relativePath,
  });
  assert.notEqual(conflictedDiff.currentHash, conflictedDiff.expectedCurrentHash);

  await assertRejectsCode(
    fixture.store.restore({
      snapshotId: fixture.checked.snapshotId,
      path: fixture.relativePath,
      expectedCurrentHash: fixture.diff.expectedCurrentHash,
      idempotencyKey: 'external-conflict',
    }),
    'CONFLICT',
  );

  assert.equal(await fs.readFile(fixture.target, 'utf8'), 'external edit\n');
});

test('restore is idempotent for the same key and does not rewrite blobs', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const blobsBefore = await treeHashes(path.join(context.dataDir, 'blobs'));
  const request = {
    snapshotId: fixture.checked.snapshotId,
    path: fixture.relativePath,
    expectedCurrentHash: fixture.diff.expectedCurrentHash,
    idempotencyKey: 'idempotent-restore',
  };

  const first = await fixture.store.restore(request);
  const blobsAfterFirst = await treeHashes(path.join(context.dataDir, 'blobs'));
  const second = await fixture.store.restore(request);
  const blobsAfterSecond = await treeHashes(path.join(context.dataDir, 'blobs'));

  assert.equal(first.status, 'restored');
  assert.equal(second.status, 'restored');
  assert.equal(typeof first.checkpointId, 'string');
  assert.equal(second.checkpointId, first.checkpointId);
  assert.equal(second.hash, first.hash);
  assert.equal(second.sequence, first.sequence);
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.before);
  assert.deepEqual(blobsAfterFirst, blobsBefore);
  assert.deepEqual(blobsAfterSecond, blobsAfterFirst);
  assert.ok((await findFiles(path.join(context.dataDir, 'safety'), () => true)).length > 0);
});

test('a new restore key with a stale expected hash conflicts after an earlier restore', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const request = {
    snapshotId: fixture.checked.snapshotId,
    path: fixture.relativePath,
    expectedCurrentHash: fixture.diff.expectedCurrentHash,
    idempotencyKey: 'first-restore',
  };
  await fixture.store.restore(request);

  await assertRejectsCode(
    fixture.store.restore({ ...request, idempotencyKey: 'second-restore' }),
    'CONFLICT',
  );
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.before);
});

test('failed restore never leaves a partially written target', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const original = await fs.readFile(fixture.target);

  await assertRejectsCode(
    fixture.store.restore({
      snapshotId: fixture.checked.snapshotId,
      path: fixture.relativePath,
      expectedCurrentHash: '0'.repeat(64),
      idempotencyKey: 'wrong-hash',
    }),
    'CONFLICT',
  );

  assert.deepEqual(await fs.readFile(fixture.target), original);
});
