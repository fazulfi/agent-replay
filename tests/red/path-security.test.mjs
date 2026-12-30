import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  assertRejectsCode,
  createFixture,
  makeWorkspace,
  openStore,
  writeFile,
} from '../helpers.mjs';

async function assertSnapshotFailsClosed(store, beginKey) {
  let begun;
  try {
    begun = await store.begin({ sessionId: 'path-session', idempotencyKey: beginKey });
  } catch (error) {
    assert.equal(error?.code, 'UNSUPPORTED_PATH', `begin returned ${error?.code ?? error}`);
    return;
  }
  await assertRejectsCode(
    store.checkpoint({ runId: begun.runId, idempotencyKey: `${beginKey}-checkpoint` }),
    'UNSUPPORTED_PATH',
  );
}

test('restore and diff reject traversal and absolute paths outside the workspace', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const outside = path.join(context.root, 'outside.txt');
  await writeFile(outside, 'outside must survive\n');

  const hostilePaths = [
    '../outside.txt',
    'nested/../../outside.txt',
    '..\\outside.txt',
    outside,
  ];

  for (const hostilePath of hostilePaths) {
    await assertRejectsCode(
      fixture.store.diff({ snapshotId: fixture.checked.snapshotId, path: hostilePath }),
      'INVALID_PATH',
    );
    await assertRejectsCode(
      fixture.store.restore({
        snapshotId: fixture.checked.snapshotId,
        path: hostilePath,
        expectedCurrentHash: fixture.diff.expectedCurrentHash,
        idempotencyKey: `traversal-${hostilePath}`,
      }),
      'INVALID_PATH',
    );
  }

  assert.equal(await fs.readFile(outside, 'utf8'), 'outside must survive\n');
  assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.after);
});

test('snapshot fails closed on a symlink escaping the workspace', async (t) => {
  const context = await makeWorkspace(t);
  const outsideDirectory = path.join(context.root, 'outside');
  const outsideFile = path.join(outsideDirectory, 'secret.txt');
  await writeFile(outsideFile, 'outside\n');
  await fs.symlink(outsideDirectory, path.join(context.workspace, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');

  const store = await openStore(t, context);
  await assertSnapshotFailsClosed(store, 'symlink-begin');
  assert.equal(await fs.readFile(outsideFile, 'utf8'), 'outside\n');
});

test('snapshot fails closed on a Windows junction escaping the workspace', { skip: process.platform !== 'win32' }, async (t) => {
  const context = await makeWorkspace(t);
  const outsideDirectory = path.join(context.root, 'outside-junction');
  const outsideFile = path.join(outsideDirectory, 'secret.txt');
  await writeFile(outsideFile, 'junction outside\n');
  await fs.symlink(outsideDirectory, path.join(context.workspace, 'junction'), 'junction');

  const store = await openStore(t, context);
  await assertSnapshotFailsClosed(store, 'junction-begin');
  assert.equal(await fs.readFile(outsideFile, 'utf8'), 'junction outside\n');
});

test('snapshot fails closed on a hardlink to a file outside the workspace', async (t) => {
  const context = await makeWorkspace(t);
  const outsideFile = path.join(context.root, 'outside-hardlink.txt');
  await writeFile(outsideFile, 'hardlink outside\n');
  await fs.link(outsideFile, path.join(context.workspace, 'linked.txt'));

  const store = await openStore(t, context);
  await assertSnapshotFailsClosed(store, 'hardlink-begin');
  assert.equal(await fs.readFile(outsideFile, 'utf8'), 'hardlink outside\n');
});

test('restore and diff reject ADS path syntax before lookup', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);

  for (const adsPath of ['note.txt:secret', 'note.txt:secret:$DATA']) {
    await assertRejectsCode(
      fixture.store.diff({ snapshotId: fixture.checked.snapshotId, path: adsPath }),
      'UNSUPPORTED_PATH',
    );
    await assertRejectsCode(
      fixture.store.restore({
        snapshotId: fixture.checked.snapshotId,
        path: adsPath,
        expectedCurrentHash: fixture.diff.expectedCurrentHash,
        idempotencyKey: `ads-${adsPath}`,
      }),
      'UNSUPPORTED_PATH',
    );
  }
});

test('restore and diff reject UNC and Windows device namespace paths', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  const unsupportedPaths = [
    '\\\\server\\share\\outside.txt',
    '//server/share/outside.txt',
    '\\\\?\\C:\\outside.txt',
    '\\\\.\\C:\\outside.txt',
  ];

  for (const unsupportedPath of unsupportedPaths) {
    await assertRejectsCode(
      fixture.store.diff({ snapshotId: fixture.checked.snapshotId, path: unsupportedPath }),
      'UNSUPPORTED_PATH',
    );
    await assertRejectsCode(
      fixture.store.restore({
        snapshotId: fixture.checked.snapshotId,
        path: unsupportedPath,
        expectedCurrentHash: fixture.diff.expectedCurrentHash,
        idempotencyKey: `unsupported-${unsupportedPath}`,
      }),
      'UNSUPPORTED_PATH',
    );
  }
});
