import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundlePath = process.env.AGENT_REPLAY_SMOKE_BUNDLE
  ? resolve(process.env.AGENT_REPLAY_SMOKE_BUNDLE)
  : resolve(root, "server", "dist", "index.mjs");
const originalContent = "Hello from Agent Replay!\n";
const badContent = "This greeting was changed by the deterministic bad edit.\n";
const timeout = 30_000;

function hash(data) {
  return createHash("sha256").update(data).digest("hex");
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function toolData(result) {
  if (result.isError) {
    const text = (result.content ?? [])
      .filter((item) => item.type === "text")
      .map((item) => item.text)
      .join("\n");
    throw new Error(`MCP tool returned an error: ${text}`);
  }
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }
  const text = (result.content ?? [])
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join("\n");
  if (!text) throw new Error("MCP tool returned no content");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`MCP tool returned non-JSON content: ${text}`);
  }
}

async function callTool(client, name, args = {}) {
  const result = await client.callTool(
    { name, arguments: args },
    undefined,
    { timeout },
  );
  return toolData(result);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  if (!(await exists(bundlePath))) {
    throw new Error(
      "SMOKE PENDING: server/dist/index.mjs is missing. Run npm run build after server implementation is available.",
    );
  }

  const tempRoot = await mkdtemp(resolve(tmpdir(), "agent-replay-smoke-"));
  const workspace = resolve(tempRoot, "workspace");
  const dataDir = resolve(tempRoot, "data");
  const homeDir = resolve(tempRoot, "home");
  const greetingPath = resolve(workspace, "greeting.txt");
  const smokeKey = randomBytes(32).toString("base64");
  let client;
  let transport;
  let stderr = "";

  try {
    await mkdir(workspace, { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await mkdir(homeDir, { recursive: true });
    await writeFile(greetingPath, originalContent, "utf8");

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundlePath],
      cwd: workspace,
      env: {
        AGENT_REPLAY_WORKSPACE: workspace,
        AGENT_REPLAY_DATA_DIR: dataDir,
        AGENT_REPLAY_KEY: smokeKey,
        HOME: homeDir,
        USERPROFILE: homeDir,
      },
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-64_000);
    });

    client = new Client(
      { name: "agent-replay-smoke", version: "0.1.0" },
      { capabilities: {} },
    );
    await client.connect(transport, { timeout });
    console.log(`Initialized MCP server: ${JSON.stringify(client.getServerVersion())}`);

    const listed = await client.listTools(undefined, { timeout });
    const names = new Set(listed.tools.map((tool) => tool.name));
    for (const name of [
      "replay_begin",
      "replay_checkpoint",
      "replay_status",
      "replay_diff",
      "replay_restore",
      "replay_open",
    ]) {
      assert(names.has(name), `Missing MCP tool: ${name}`);
    }
    console.log(`Listed tools: ${[...names].sort().join(", ")}`);

    const begun = await callTool(client, "replay_begin", {
      sessionId: "smoke-session",
      idempotencyKey: "smoke-begin",
    });
    assert(begun.runId && begun.snapshotId, "replay_begin did not return runId and snapshotId");
    assert(begun.status === "recording", "replay_begin did not enter recording state");
    console.log(`Began run: ${begun.runId}`);

    await writeFile(greetingPath, badContent, "utf8");
    const checked = await callTool(client, "replay_checkpoint", {
      runId: begun.runId,
      idempotencyKey: "smoke-checkpoint",
    });
    assert(checked.status === "checkpointed", "replay_checkpoint did not close the run");
    assert(checked.snapshotId, "replay_checkpoint did not return snapshotId");
    assert(JSON.stringify(checked.changes).includes("greeting.txt"), "Checkpoint missed greeting.txt");
    console.log(`Checkpointed run: ${checked.runId}`);

    const status = await callTool(client, "replay_status");
    assert(status.integrity === "ok", "replay_status did not report integrity ok");
    assert(JSON.stringify(status.runs).includes(begun.runId), "replay_status omitted the smoke run");
    console.log("Status integrity: ok");

    const diff = await callTool(client, "replay_diff", {
      snapshotId: checked.snapshotId,
      path: "greeting.txt",
    });
    assert(diff.path === "greeting.txt", "replay_diff returned the wrong path");
    assert(diff.before.includes(originalContent.trim()), "replay_diff omitted the before content");
    assert(diff.after.includes(badContent.trim()), "replay_diff omitted the after content");
    assert(diff.restorable === true, "replay_diff marked greeting.txt non-restorable");
    assert(diff.currentHash && diff.expectedCurrentHash, "replay_diff omitted hashes");
    console.log("Diff verified: before -> bad edit");

    const restored = await callTool(client, "replay_restore", {
      snapshotId: checked.snapshotId,
      path: "greeting.txt",
      expectedCurrentHash: diff.expectedCurrentHash,
      idempotencyKey: "smoke-restore",
    });
    assert(restored.status === "restored", "replay_restore did not report restored");
    assert(restored.checkpointId, "replay_restore did not create a safety checkpoint");
    assert(restored.hash === hash(originalContent), "replay_restore returned the wrong hash");
    const actual = await readFile(greetingPath, "utf8");
    assert(actual === originalContent, "Restored file content does not match the original");
    console.log(`Restored greeting.txt with safety checkpoint: ${restored.checkpointId}`);

    const finalStatus = await callTool(client, "replay_status");
    assert(finalStatus.integrity === "ok", "Final status integrity is not ok");
    console.log("SMOKE PASS: begin/checkpoint/status/diff/restore verified");
  } finally {
    await client?.close().catch(() => {});
    await transport?.close().catch(() => {});
    await rm(tempRoot, { recursive: true, force: true });
    if (stderr.trim()) {
      console.error("MCP server stderr (tail):");
      console.error(stderr.trim());
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
