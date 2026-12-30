import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import {
  assertRejectsCode,
  makeWorkspace,
  openStore,
  writeFile,
} from '../helpers.mjs';

test('begin is idempotent by session and key and rejects key reuse across sessions', async (t) => {
  const context = await makeWorkspace(t);
  await writeFile(path.join(context.workspace, 'note.txt'), 'note\n');
  const store = await openStore(t, context);
  const request = { sessionId: 'session-a', idempotencyKey: 'same-begin-key' };

  const [first, second] = await Promise.all([store.begin(request), store.begin(request)]);
  assert.deepEqual(second, first);
  assert.equal(first.status, 'recording');
  assert.equal(typeof first.runId, 'string');
  assert.equal(typeof first.snapshotId, 'string');
  assert.equal(typeof first.sequence, 'number');

  await assertRejectsCode(
    store.begin({ sessionId: 'session-b', idempotencyKey: 'same-begin-key' }),
    'IDEMPOTENCY_CONFLICT',
  );
});

test('checkpoint is idempotent and rejects key reuse for another run', async (t) => {
  const context = await makeWorkspace(t);
  await writeFile(path.join(context.workspace, 'note.txt'), 'before\n');
  const store = await openStore(t, context);
  const begun = await store.begin({ sessionId: 'session-a', idempotencyKey: 'begin-a' });
  await writeFile(path.join(context.workspace, 'note.txt'), 'after\n');

  const [first, second] = await Promise.all([
    store.checkpoint({ runId: begun.runId, idempotencyKey: 'same-checkpoint-key' }),
    store.checkpoint({ runId: begun.runId, idempotencyKey: 'same-checkpoint-key' }),
  ]);
  assert.deepEqual(second, first);
  assert.equal(first.status, 'checkpointed');

  const other = await store.begin({ sessionId: 'session-b', idempotencyKey: 'begin-b' });
  await assertRejectsCode(
    store.checkpoint({ runId: other.runId, idempotencyKey: 'same-checkpoint-key' }),
    'IDEMPOTENCY_CONFLICT',
  );
  await assertRejectsCode(
    store.checkpoint({ runId: begun.runId, idempotencyKey: 'new-key-on-closed-run' }),
    'RUN_CLOSED',
  );
  await assertRejectsCode(
    store.checkpoint({ runId: 'missing-run', idempotencyKey: 'missing-run-key' }),
    'RUN_NOT_FOUND',
  );
});

test('parallel runs receive distinct run ids and monotonic unique sequences', async (t) => {
  const context = await makeWorkspace(t);
  await writeFile(path.join(context.workspace, 'note.txt'), 'parallel\n');
  const store = await openStore(t, context);

  const runs = await Promise.all(
    Array.from({ length: 5 }, (_, index) => store.begin({
      sessionId: `parallel-session-${index}`,
      idempotencyKey: `parallel-begin-${index}`,
    })),
  );

  assert.equal(new Set(runs.map((run) => run.runId)).size, runs.length);
  assert.equal(new Set(runs.map((run) => run.sequence)).size, runs.length);
  assert.ok(runs.every((run) => Number.isInteger(run.sequence) && run.sequence > 0));
  const maxSequence = Math.max(...runs.map((run) => run.sequence));

  const status = await store.status();
  assert.equal(status.integrity, 'ok');
  assert.ok(status.lastSequence >= maxSequence);
  for (const run of runs) {
    assert.ok(status.runs.some((item) => item.runId === run.runId));
  }
});
