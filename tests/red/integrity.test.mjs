import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  assertRejectsCode,
  createFixture,
  findFiles,
  makeWorkspace,
  openStore,
  writeFile,
} from '../helpers.mjs';

async function flipMiddleByte(file) {
  const handle = await fs.open(file, 'r+');
  try {
    const stat = await handle.stat();
    assert.ok(stat.size > 0, `cannot tamper empty file: ${file}`);
    const position = Math.floor(stat.size / 2);
    const byte = Buffer.alloc(1);
    await handle.read(byte, 0, 1, position);
    byte[0] ^= 0xff;
    await handle.write(byte, 0, 1, position);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

test('restore rejects a corrupted blob without changing the target', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const blobs = await findFiles(path.join(context.dataDir, 'blobs'), (file) => file.endsWith('.gz'));
  assert.ok(blobs.length > 0, 'checkpoint must persist at least one blob');
  await flipMiddleByte(blobs[0]);

  await assertRejectsCode(
    fixture.store.restore({
      snapshotId: fixture.checked.snapshotId,
      path: fixture.relativePath,
      expectedCurrentHash: fixture.diff.expectedCurrentHash,
      idempotencyKey: 'corrupt-blob',
    }),
    'INTEGRITY_ERROR',
  );
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.after);
});

test('diff and restore reject a corrupted manifest', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const manifests = await findFiles(path.join(context.dataDir, 'manifests'), (file) => file.endsWith('.json'));
  assert.ok(manifests.length > 0, 'checkpoint must persist at least one manifest');
  await flipMiddleByte(manifests[0]);

  await assertRejectsCode(
    fixture.store.diff({ snapshotId: fixture.checked.snapshotId, path: fixture.relativePath }),
    'INTEGRITY_ERROR',
  );
  await assertRejectsCode(
    fixture.store.restore({
      snapshotId: fixture.checked.snapshotId,
      path: fixture.relativePath,
      expectedCurrentHash: fixture.diff.expectedCurrentHash,
      idempotencyKey: 'corrupt-manifest',
    }),
    'INTEGRITY_ERROR',
  );
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.after);
});

test('startup rejects a tampered audit event chain', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const eventsFile = path.join(context.dataDir, 'events.jsonl');
  await flipMiddleByte(eventsFile);

  await assertRejectsCode(openStore(t, context), 'INTEGRITY_ERROR');
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.after);
});

test('startup rejects truncation of the append-only event log', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const eventsFile = path.join(context.dataDir, 'events.jsonl');
  const stat = await fs.stat(eventsFile);
  assert.ok(stat.size > 1, 'event log must contain persisted records');
  await fs.truncate(eventsFile, stat.size - 1);

  await assertRejectsCode(openStore(t, context), 'INTEGRITY_ERROR');
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.after);
});

test('startup rejects rollback to an older valid chain below the signed anchor', async (t) => {
  const context = await makeWorkspace(t);
  const target = path.join(context.workspace, 'rollback.txt');
  await writeFile(target, 'version one\n');
  const store = await openStore(t, context);

  const first = await store.begin({ sessionId: 'rollback-session', idempotencyKey: 'rollback-begin-1' });
  await store.checkpoint({ runId: first.runId, idempotencyKey: 'rollback-checkpoint-1' });
  const rollbackCopy = path.join(context.root, 'valid-chain-rollback-copy');
  await fs.cp(context.dataDir, rollbackCopy, { recursive: true });

  await writeFile(target, 'version two\n');
  const second = await store.begin({ sessionId: 'rollback-session', idempotencyKey: 'rollback-begin-2' });
  const secondCheckpoint = await store.checkpoint({ runId: second.runId, idempotencyKey: 'rollback-checkpoint-2' });
  assert.ok(secondCheckpoint.sequence > first.sequence);

  await fs.rm(context.dataDir, { recursive: true, force: true });
  await fs.cp(rollbackCopy, context.dataDir, { recursive: true });

  await assertRejectsCode(openStore(t, context), 'INTEGRITY_ERROR');
  assert.equal(await fs.readFile(target, 'utf8'), 'version two\n');
});
