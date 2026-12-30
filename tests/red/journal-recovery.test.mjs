import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  closeStore,
  createFixture,
  makeWorkspace,
  openStore,
} from '../helpers.mjs';

const preloadPath = fileURLToPath(new URL('../helpers/crash-on-mutation.mjs', import.meta.url));
const childPath = fileURLToPath(new URL('../helpers/restore-child.mjs', import.meta.url));

function runRestoreChild(context, request, crashAt = 0) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--import',
      pathToFileURL(preloadPath).href,
      childPath,
    ], {
      cwd: context.workspace,
      env: {
        ...process.env,
        AGENT_REPLAY_WORKSPACE: context.workspace,
        AGENT_REPLAY_DATA_DIR: context.dataDir,
        AGENT_REPLAY_KEY: context.key,
        AGENT_REPLAY_TEST_RESTORE_ARGS: JSON.stringify(request),
        AGENT_REPLAY_TEST_CRASH_AT: String(crashAt),
      },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    const messages = [];
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`restore child timed out at crash point ${crashAt}: ${stderr}`));
    }, 15_000);

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('message', (message) => messages.push(message));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, messages, stderr });
    });
  });
}

function restoreMutations(result, context, target) {
  const readyIndex = result.messages.findIndex((message) => message.type === 'ready');
  const resultIndex = result.messages.findIndex((message) => message.type === 'result');
  assert.ok(readyIndex >= 0, `child never became ready: ${result.stderr}`);
  assert.ok(resultIndex > readyIndex, `child never completed restore: ${result.stderr}`);
  return result.messages.slice(readyIndex + 1, resultIndex).filter((message) => {
    if (message.type !== 'mutation') return false;
    return message.paths.some((candidate) => {
      const absolute = path.resolve(candidate);
      if (absolute === target) return true;
      const relative = path.relative(context.dataDir, absolute);
      return relative !== '' && !relative.startsWith('..') && /journal|safety/i.test(relative);
    });
  });
}

test('startup recovers crashes after every journal and safety mutation', { timeout: 180_000 }, async (t) => {
  const baselineContext = await makeWorkspace(t);
  const baseline = await createFixture(t, baselineContext);
  const request = {
    snapshotId: baseline.checked.snapshotId,
    path: baseline.relativePath,
    expectedCurrentHash: baseline.diff.expectedCurrentHash,
    idempotencyKey: 'journal-baseline',
  };
  await closeStore(baselineContext, baseline.store);

  const baselineRun = await runRestoreChild(baselineContext, request);
  assert.equal(baselineRun.code, 0, baselineRun.stderr);
  const mutations = restoreMutations(baselineRun, baselineContext, baseline.target);
  assert.ok(mutations.length > 0, 'restore must mutate a journal or safety checkpoint');

  for (const mutation of mutations) {
    await t.test(`recovers mutation ${mutation.index}: ${mutation.operation}`, async (t) => {
      const context = await makeWorkspace(t);
      const fixture = await createFixture(t, context);
      const crashRequest = {
        snapshotId: fixture.checked.snapshotId,
        path: fixture.relativePath,
        expectedCurrentHash: fixture.diff.expectedCurrentHash,
        idempotencyKey: `journal-crash-${mutation.index}`,
      };
      await closeStore(context, fixture.store);

      const crashed = await runRestoreChild(context, crashRequest, mutation.index);
      assert.equal(crashed.code, 97, `expected deterministic crash: ${crashed.stderr}`);

      const recovered = await openStore(t, context);
      const status = await recovered.status();
      assert.equal(status.integrity, 'ok');
      const content = await fs.readFile(fixture.target, 'utf8');
      assert.ok(content === fixture.before || content === fixture.after, 'recovery left a partial target');

      const currentDiff = await recovered.diff({
        snapshotId: fixture.checked.snapshotId,
        path: fixture.relativePath,
      });
      await recovered.restore({
        snapshotId: fixture.checked.snapshotId,
        path: fixture.relativePath,
        expectedCurrentHash: currentDiff.currentHash,
        idempotencyKey: `journal-retry-${mutation.index}`,
      });
      assert.equal(await fs.readFile(fixture.target, 'utf8'), fixture.before);
    });
  }

  assert.equal(baselineRun.messages.some((message) => message.type === 'crash'), false);
});
