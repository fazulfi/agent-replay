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

test('data directory inside the workspace is rejected', async (t) => {
  const context = await makeWorkspace(t);
  const insideDataDir = path.join(context.workspace, '.agent-replay');

  await assertRejectsCode(
    openStore(t, context, { dataDir: insideDataDir }),
    'INVALID_PATH',
  );
  await assert.rejects(fs.stat(insideDataDir), { code: 'ENOENT' });
});

test('data directory junction or symlink into the workspace is rejected', async (t) => {
  const context = await makeWorkspace(t);
  const insideDataDir = path.join(context.workspace, '.replay-data');
  await fs.mkdir(insideDataDir, { recursive: true });
  const linkedDataDir = path.join(context.root, 'linked-data');
  await fs.symlink(insideDataDir, linkedDataDir, process.platform === 'win32' ? 'junction' : 'dir');

  await assertRejectsCode(
    openStore(t, context, { dataDir: linkedDataDir }),
    'INVALID_PATH',
  );
});

test('data directory symlink or junction is rejected even when it points outside', async (t) => {
  const context = await makeWorkspace(t);
  const realDataDir = path.join(context.root, 'real-data');
  await fs.mkdir(realDataDir, { recursive: true });
  const linkedDataDir = path.join(context.root, 'linked-data');
  await fs.symlink(realDataDir, linkedDataDir, process.platform === 'win32' ? 'junction' : 'dir');

  await assertRejectsCode(
    openStore(t, context, { dataDir: linkedDataDir }),
    'UNSUPPORTED_PATH',
  );
});

test('checkpoint does not scan or persist the external data directory', async (t) => {
  const context = await makeWorkspace(t);
  const fixture = await createFixture(t, context);
  await writeFile(path.join(context.dataDir, 'must-not-be-scanned.txt'), 'external store marker\n');

  const status = await fixture.store.status();
  assert.equal(status.workspace, context.workspace);
  assert.equal(JSON.stringify(status).includes('must-not-be-scanned.txt'), false);
  assert.equal(JSON.stringify(fixture.checked).includes('must-not-be-scanned.txt'), false);
  assert.equal(JSON.stringify(fixture.diff).includes('must-not-be-scanned.txt'), false);
});
