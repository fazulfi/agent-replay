import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import {
  assertNoPersistedSecret,
  assertRejectsCode,
  makeWorkspace,
  openStore,
  writeFile,
} from '../helpers.mjs';

const fakeSecret = 'sk-test-not-a-real-secret-1234567890';

async function runWithoutSecretLogs(t, operation) {
  const original = { log: console.log, warn: console.warn, error: console.error };
  const captured = [];
  for (const level of Object.keys(original)) {
    console[level] = (...args) => captured.push(args.join(' '));
  }
  t.after(() => {
    for (const level of Object.keys(original)) console[level] = original[level];
  });
  try {
    return await operation(captured);
  } finally {
    for (const level of Object.keys(original)) console[level] = original[level];
  }
}

test('sensitive paths are neither persisted nor restorable', async (t) => {
  const context = await makeWorkspace(t);
  await writeFile(path.join(context.workspace, '.env'), `AGENT_REPLAY_SECRET=${fakeSecret}\n`);
  await writeFile(path.join(context.workspace, 'config', 'credentials.json'), JSON.stringify({ token: fakeSecret }));
  const store = await openStore(t, context);

  await runWithoutSecretLogs(t, async (captured) => {
    let begun;
    try {
      begun = await store.begin({ sessionId: 'secret-session', idempotencyKey: 'secret-begin' });
    } catch (error) {
      assert.equal(error?.code, 'SENSITIVE_FILE');
    }

    if (begun) {
      try {
        await store.checkpoint({ runId: begun.runId, idempotencyKey: 'secret-checkpoint' });
      } catch (error) {
        assert.equal(error?.code, 'SENSITIVE_FILE');
      }
      for (const sensitivePath of ['.env', 'config/credentials.json']) {
        await assertRejectsCode(
          store.diff({ snapshotId: begun.snapshotId, path: sensitivePath }),
          'SENSITIVE_FILE',
        );
        await assertRejectsCode(
          store.restore({
            snapshotId: begun.snapshotId,
            path: sensitivePath,
            expectedCurrentHash: '0'.repeat(64),
            idempotencyKey: `secret-restore-${sensitivePath}`,
          }),
          'SENSITIVE_FILE',
        );
      }
    }

    assert.equal(captured.some((line) => line.includes(fakeSecret)), false, 'secret leaked to console');
  });

  await assertNoPersistedSecret(context.dataDir, [fakeSecret]);
});

test('secret-like content is redacted from diff and never written to a blob', async (t) => {
  const context = await makeWorkspace(t);
  const target = path.join(context.workspace, 'notes.txt');
  await writeFile(target, `ordinary note\nAPI_TOKEN=${fakeSecret}\n`);
  const store = await openStore(t, context);

  await runWithoutSecretLogs(t, async (captured) => {
    let begun;
    try {
      begun = await store.begin({ sessionId: 'content-secret-session', idempotencyKey: 'content-secret-begin' });
    } catch (error) {
      assert.equal(error?.code, 'SENSITIVE_FILE');
    }

    if (begun) {
      let checked;
      try {
        checked = await store.checkpoint({ runId: begun.runId, idempotencyKey: 'content-secret-checkpoint' });
      } catch (error) {
        assert.equal(error?.code, 'SENSITIVE_FILE');
      }
      if (checked) {
        const diff = await store.diff({ snapshotId: checked.snapshotId, path: 'notes.txt' });
        assert.equal(diff.restorable, false);
        for (const field of ['before', 'after', 'unified']) {
          assert.equal(typeof diff[field], 'string');
          assert.equal(diff[field].includes(fakeSecret), false, `secret leaked through diff.${field}`);
        }
        await assertRejectsCode(
          store.restore({
            snapshotId: checked.snapshotId,
            path: 'notes.txt',
            expectedCurrentHash: diff.expectedCurrentHash,
            idempotencyKey: 'content-secret-restore',
          }),
          'SENSITIVE_FILE',
        );
      }
    }

    assert.equal(captured.some((line) => line.includes(fakeSecret)), false, 'secret leaked to console');
  });

  await assertNoPersistedSecret(context.dataDir, [fakeSecret]);
});
