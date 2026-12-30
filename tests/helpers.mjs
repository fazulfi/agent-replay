import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const projectRoot = fileURLToPath(new URL('..', import.meta.url));
export const testKey = Buffer.alloc(32, 7).toString('base64');

export async function tempRoot(t, beforeCleanup = async () => {}) {
  const created = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-replay-test-'));
  const root = await fs.realpath(created);
  t.after(async () => {
    await beforeCleanup();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return root;
}

export async function makeWorkspace(t) {
  const context = {
    closers: [],
  };
  const root = await tempRoot(t, async () => {
    for (const close of context.closers.reverse()) {
      await close();
    }
  });
  Object.assign(context, {
    root,
    workspace: path.join(root, 'workspace'),
    dataDir: path.join(root, 'data'),
    key: testKey,
  });
  await fs.mkdir(context.workspace, { recursive: true });
  return context;
}

export function useTestKey(t) {
  const previous = process.env.AGENT_REPLAY_KEY;
  process.env.AGENT_REPLAY_KEY = testKey;
  t.after(() => {
    if (previous === undefined) delete process.env.AGENT_REPLAY_KEY;
    else process.env.AGENT_REPLAY_KEY = previous;
  });
  return testKey;
}

export async function importCore() {
  const coreUrl = pathToFileURL(path.join(projectRoot, 'server', 'core.mjs')).href;
  return import(coreUrl);
}

export async function openStore(t, context, options = {}) {
  const { createReplayStore } = await importCore();
  assert.equal(typeof createReplayStore, 'function', 'server/core.mjs must export createReplayStore');
  const { omitKey, ...storeOptions } = options;
  const config = {
    workspace: context.workspace,
    dataDir: context.dataDir,
    key: context.key,
    ...storeOptions,
  };
  if (omitKey) delete config.key;
  const store = await createReplayStore(config);
  assert.equal(typeof store.init, 'function', 'ReplayStore.init() is required');
  await store.init();
  if (typeof store.close === 'function') {
    const close = async () => store.close();
    close.store = store;
    context.closers.push(close);
  }
  return store;
}

export async function closeStore(context, store) {
  const index = context.closers.findIndex((close) => close.store === store);
  if (index >= 0) context.closers.splice(index, 1);
  if (typeof store.close === 'function') await store.close();
}

export async function writeFile(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
}

export async function readFile(filePath) {
  return fs.readFile(filePath, 'utf8');
}

export async function readJson(filePath) {
  return JSON.parse(await readFile(filePath));
}

export async function assertRejectsCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error?.code, code, `expected error code ${code}, received ${error?.code ?? error?.name}`);
    return true;
  });
}

export async function createFixture(t, context, options = {}) {
  const relativePath = options.path ?? 'note.txt';
  const before = options.before ?? 'before\n';
  const after = options.after ?? 'after\n';
  const target = path.join(context.workspace, relativePath);
  await writeFile(target, before);

  const store = await openStore(t, context);
  const begun = await store.begin({
    sessionId: options.sessionId ?? 'session-test',
    idempotencyKey: options.beginKey ?? 'begin-test',
  });
  await writeFile(target, after);
  const checked = await store.checkpoint({
    runId: begun.runId,
    idempotencyKey: options.checkpointKey ?? 'checkpoint-test',
  });
  const diff = await store.diff({ snapshotId: checked.snapshotId, path: relativePath });

  return { store, target, relativePath, before, after, begun, checked, diff };
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function listFiles(root) {
  const files = [];
  async function walk(directory) {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else files.push(absolute);
    }
  }
  await walk(root);
  return files.sort();
}

export async function treeHashes(root) {
  const result = {};
  for (const file of await listFiles(root)) {
    result[path.relative(root, file).split(path.sep).join('/')] = sha256(await fs.readFile(file));
  }
  return result;
}

export async function findFiles(root, predicate) {
  return (await listFiles(root)).filter(predicate);
}

export async function assertNoPersistedSecret(root, secrets) {
  const needles = [...new Set(secrets.flatMap((secret) => [
    secret,
    Buffer.from(secret).toString('base64'),
    encodeURIComponent(secret),
  ]))];
  for (const file of await listFiles(root)) {
    assert.equal(path.basename(file).includes(secrets[0]), false, `secret leaked into filename: ${file}`);
    const content = await fs.readFile(file);
    const text = content.toString('utf8');
    for (const needle of needles) {
      assert.equal(content.includes(Buffer.from(needle)), false, `secret leaked into ${file}`);
      assert.equal(text.includes(needle), false, `secret leaked into ${file}`);
    }
  }
}

export function toolText(result) {
  const text = result?.content?.find((item) => item.type === 'text')?.text;
  assert.equal(typeof text, 'string', 'MCP tool must return text content');
  return text;
}

export function toolJson(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  return JSON.parse(toolText(result));
}
