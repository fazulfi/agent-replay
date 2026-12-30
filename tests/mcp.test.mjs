import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import {
  makeWorkspace,
  projectRoot,
  readJson,
  sha256,
  toolJson,
  writeFile,
} from './helpers.mjs';

const requiredTools = {
  replay_begin: ['sessionId', 'idempotencyKey'],
  replay_checkpoint: ['runId', 'idempotencyKey'],
  replay_status: [],
  replay_diff: ['snapshotId', 'path'],
  replay_restore: ['snapshotId', 'path', 'expectedCurrentHash', 'idempotencyKey'],
  replay_open: [],
};

async function resolveServerEntry() {
  const manifestPath = path.join(projectRoot, 'step.plugin.json');
  const manifest = await readJson(manifestPath);
  const configured = manifest.mcpServers?.['agent-replay']?.args ?? [];
  const candidates = [
    path.join(projectRoot, 'server', 'index.mjs'),
    ...configured.map((argument) => path.resolve(projectRoot, argument)),
    path.join(projectRoot, 'server', 'dist', 'index.mjs'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try the next documented entry point.
    }
  }
  assert.fail(`MCP server entry not found; checked: ${candidates.join(', ')}`);
}

async function connect(t, context, options = {}) {
  const entry = await resolveServerEntry();
  const env = {
    ...process.env,
    AGENT_REPLAY_DATA_DIR: context.dataDir,
    AGENT_REPLAY_KEY: context.key,
  };
  if (options.workspaceEnv !== false) env.AGENT_REPLAY_WORKSPACE = context.workspace;
  else delete env.AGENT_REPLAY_WORKSPACE;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    cwd: options.cwd ?? context.workspace,
    env,
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const client = new Client({ name: 'agent-replay-tests', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport, { timeout: 10_000 });
  context.closers.push(async () => {
    const pid = transport.pid;
    await Promise.race([
      client.close().catch(() => {}),
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 3_000);
        timer.unref();
      }),
    ]);
    if (pid) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // The transport may already have reaped the child.
      }
    }
  });
  return { client, stderr: () => stderr };
}

async function expectToolError(client, name, args) {
  let result;
  try {
    result = await client.callTool({ name, arguments: args });
  } catch (error) {
    assert.match(error?.message ?? '', /validation|invalid|required|schema/i);
    return;
  }
  assert.equal(result.isError, true, `${name} must reject invalid arguments`);
}

test('MCP stdio handshake advertises the six replay tools with strict schemas', async (t) => {
  const context = await makeWorkspace(t);
  const { client } = await connect(t, context);

  assert.equal(client.getServerVersion()?.name, 'agent-replay');
  assert.equal(typeof client.getServerVersion()?.version, 'string');
  assert.ok(client.getServerCapabilities()?.tools);

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), Object.keys(requiredTools).sort());
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 0);
    const schema = tool.inputSchema;
    assert.equal(schema?.type, 'object');
    assert.deepEqual([...(schema.required ?? [])].sort(), [...requiredTools[tool.name]].sort());
    for (const required of requiredTools[tool.name]) {
      assert.equal(schema.properties?.[required]?.type, 'string', `${tool.name}.${required} must be a string`);
    }
  }
});

test('MCP rejects missing required tool arguments', async (t) => {
  const context = await makeWorkspace(t);
  const { client } = await connect(t, context);

  await expectToolError(client, 'replay_begin', { sessionId: 'session-only' });
  await expectToolError(client, 'replay_checkpoint', { runId: 'run-only' });
  await expectToolError(client, 'replay_diff', { snapshotId: 'snapshot-only' });
  await expectToolError(client, 'replay_restore', { snapshotId: 'snapshot-only', path: 'note.txt' });
});

test('MCP tools drive begin, checkpoint, status, diff, and restore over stdio', async (t) => {
  const context = await makeWorkspace(t);
  const target = path.join(context.workspace, 'mcp-note.txt');
  const before = 'before MCP\n';
  const after = 'after MCP\n';
  await writeFile(target, before);
  const { client } = await connect(t, context);

  const begun = toolJson(await client.callTool({
    name: 'replay_begin',
    arguments: { sessionId: 'mcp-session', idempotencyKey: 'mcp-begin' },
  }));
  assert.equal(begun.status, 'recording');
  await writeFile(target, after);

  const checked = toolJson(await client.callTool({
    name: 'replay_checkpoint',
    arguments: { runId: begun.runId, idempotencyKey: 'mcp-checkpoint' },
  }));
  assert.equal(checked.status, 'checkpointed');
  assert.equal(checked.runId, begun.runId);

  const status = toolJson(await client.callTool({ name: 'replay_status', arguments: {} }));
  assert.equal(status.integrity, 'ok');
  assert.ok(status.runs.some((run) => run.runId === begun.runId));

  const diff = toolJson(await client.callTool({
    name: 'replay_diff',
    arguments: { snapshotId: checked.snapshotId, path: 'mcp-note.txt' },
  }));
  assert.equal(diff.before, before);
  assert.equal(diff.after, after);
  assert.equal(diff.expectedCurrentHash, sha256(after));

  const restored = toolJson(await client.callTool({
    name: 'replay_restore',
    arguments: {
      snapshotId: checked.snapshotId,
      path: 'mcp-note.txt',
      expectedCurrentHash: diff.expectedCurrentHash,
      idempotencyKey: 'mcp-restore',
    },
  }));
  assert.equal(restored.status, 'restored');
  assert.equal(await fs.readFile(target, 'utf8'), before);
});

test('project-local plugin cwd resolves to the workspace without an env override', async (t) => {
  const context = await makeWorkspace(t);
  const pluginCwd = path.join(context.workspace, '.stepcode', 'plugins', 'agent-replay');
  await fs.mkdir(pluginCwd, { recursive: true });
  const { client } = await connect(t, context, { cwd: pluginCwd, workspaceEnv: false });

  const status = toolJson(await client.callTool({ name: 'replay_status', arguments: {} }));
  assert.equal(status.integrity, 'ok');
  assert.equal(status.workspace, context.workspace);
});
