import path from "node:path";
import os from "node:os";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const ERROR_MESSAGES = {
  INVALID_PATH: "The requested path is invalid.",
  UNSUPPORTED_PATH: "The requested path type is not supported.",
  SENSITIVE_FILE: "The requested file is sensitive and cannot be recorded or restored.",
  NOT_FOUND: "The requested replay record was not found.",
  CONFLICT: "The file changed after the expected checkpoint; create a new checkpoint and confirm again.",
  INTEGRITY_ERROR: "Replay data failed integrity verification.",
  ENCRYPTION_UNAVAILABLE: "Encryption support is unavailable; the operation was not performed.",
  IDEMPOTENCY_CONFLICT: "The idempotency key was already used for a different operation.",
  RUN_NOT_FOUND: "The replay run was not found.",
  RUN_CLOSED: "The replay run is already closed.",
  STORAGE_ERROR: "The replay storage operation failed.",
  INTEGRATION_PENDING: "A required Agent Replay integration is not available yet.",
  WEB_SERVER_ERROR: "The local replay web server could not be started.",
  INTERNAL_ERROR: "The replay operation failed.",
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const nonEmptyString = z.string().min(1);

const stores = new Map();
const webServers = new Map();
const workspaceByRun = new Map();
const workspaceBySnapshot = new Map();
let lastWorkspace = null;

function log(message) {
  process.stderr.write(`[agent-replay] ${message}\n`);
}

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function errorResult(error) {
  const code = Object.hasOwn(ERROR_MESSAGES, error?.code) ? error.code : "INTERNAL_ERROR";
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: { code, message: ERROR_MESSAGES[code] } }),
      },
    ],
  };
}

function successResult(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value ?? null) }],
  };
}

async function runTool(operation) {
  try {
    return successResult(await operation());
  } catch (error) {
    return errorResult(error);
  }
}

function integrationError(moduleName) {
  return codedError(
    "INTEGRATION_PENDING",
    `Required Agent Replay integration ${moduleName} is not available yet.`,
  );
}

function normalizeWorkspace(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw codedError("INVALID_PATH", "workspace must be a non-empty absolute path.");
  }
  if (!path.isAbsolute(value)) {
    throw codedError("INVALID_PATH", "workspace must be an absolute path.");
  }
  return path.resolve(value);
}

function detectProjectWorkspace(cwd) {
  const pluginsDir = path.dirname(cwd);
  const stepcodeDir = path.dirname(pluginsDir);
  if (path.basename(pluginsDir) !== "plugins" || path.basename(stepcodeDir) !== ".stepcode") {
    return null;
  }
  const candidate = path.dirname(stepcodeDir);
  if (path.resolve(candidate) === path.resolve(os.homedir())) return null;
  return candidate;
}

function isPluginRoot(cwd) {
  const pluginsDir = path.dirname(cwd);
  const stepcodeDir = path.dirname(pluginsDir);
  return path.basename(pluginsDir) === "plugins" && path.basename(stepcodeDir) === ".stepcode";
}

function resolveWorkspace(explicit, { runId, snapshotId } = {}) {
  if (explicit !== undefined) return normalizeWorkspace(explicit);
  if (process.env.AGENT_REPLAY_WORKSPACE) return normalizeWorkspace(process.env.AGENT_REPLAY_WORKSPACE);
  if (runId && workspaceByRun.has(runId)) return workspaceByRun.get(runId);
  if (snapshotId && workspaceBySnapshot.has(snapshotId)) return workspaceBySnapshot.get(snapshotId);
  const detected = detectProjectWorkspace(process.cwd());
  if (detected) return detected;
  if (lastWorkspace) return lastWorkspace;
  if (isPluginRoot(process.cwd())) {
    throw codedError(
      "INVALID_PATH",
      "workspace is required when Agent Replay is installed outside a project-local .stepcode/plugins directory.",
    );
  }
  return path.resolve(process.cwd());
}

function getStore(workspace) {
  const resolved = normalizeWorkspace(workspace);
  if (!stores.has(resolved)) {
    const promise = (async () => {
      let core;
      try {
        core = await import("./core.mjs");
      } catch (error) {
        if (error?.code === "ERR_MODULE_NOT_FOUND" || error?.code === "MODULE_NOT_FOUND") {
          throw integrationError("./core.mjs");
        }
        throw error;
      }

      if (typeof core.createReplayStore !== "function") {
        throw integrationError("./core.mjs");
      }

      const store = await core.createReplayStore({ workspace: resolved });
      if (!store || typeof store.init !== "function") {
        throw integrationError("./core.mjs");
      }
      await store.init();
      return store;
    })().catch((error) => {
      stores.delete(resolved);
      throw error;
    });
    stores.set(resolved, promise);
  }
  return stores.get(resolved);
}

function normalizeWebResult(result) {
  if (!result || typeof result.url !== "string") {
    throw codedError("WEB_SERVER_ERROR", "The web server did not return a URL.");
  }

  let url;
  try {
    url = new URL(result.url);
  } catch {
    throw codedError("WEB_SERVER_ERROR", "The web server returned an invalid URL.");
  }

  if (
    url.protocol !== "http:" ||
    !LOOPBACK_HOSTS.has(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw codedError("WEB_SERVER_ERROR", "The web server URL is not a local HTTP URL.");
  }

  const oneTimeCode = result.oneTimeCode ?? result.code;
  if (typeof oneTimeCode === "string" && oneTimeCode.length > 0 && !url.hash) {
    url.hash = oneTimeCode;
  }
  if (!url.hash || url.hash === "#") {
    throw codedError("WEB_SERVER_ERROR", "The web server URL is missing its one-time code.");
  }

  return {
    url: url.toString(),
    instruction: "Press Ctrl+T in Step Code to open the Browser panel, then paste this URL.",
  };
}

function getWebServer(workspace) {
  const resolved = normalizeWorkspace(workspace);
  if (!webServers.has(resolved)) {
    const promise = (async () => {
      let web;
      try {
        web = await import("./web-server.mjs");
      } catch (error) {
        if (error?.code === "ERR_MODULE_NOT_FOUND" || error?.code === "MODULE_NOT_FOUND") {
          throw integrationError("./web-server.mjs");
        }
        throw error;
      }

      if (typeof web.startWebServer !== "function") {
        throw integrationError("./web-server.mjs");
      }

      const store = await getStore(resolved);
      const raw = await web.startWebServer({ workspace: resolved, store });
      raw.server?.once?.("close", () => webServers.delete(resolved));
      return normalizeWebResult(raw);
    })().catch((error) => {
      webServers.delete(resolved);
      throw error;
    });
    webServers.set(resolved, promise);
  }
  return webServers.get(resolved);
}

const server = new McpServer({ name: "agent-replay", version: "0.1.0" });

server.registerTool(
  "replay_begin",
  {
    description: "Start a replay run and capture the workspace state before an agent task.",
    inputSchema: z.object({
      sessionId: nonEmptyString,
      idempotencyKey: nonEmptyString,
      workspace: nonEmptyString.optional(),
    }).strict(),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (args) => runTool(async () => {
    const workspace = resolveWorkspace(args.workspace);
    const result = await (await getStore(workspace)).begin({
      sessionId: args.sessionId,
      idempotencyKey: args.idempotencyKey,
    });
    workspaceByRun.set(result.runId, workspace);
    workspaceBySnapshot.set(result.snapshotId, workspace);
    lastWorkspace = workspace;
    return { ...result, workspace };
  }),
);

server.registerTool(
  "replay_checkpoint",
  {
    description: "Capture the workspace state after an agent task and close its replay run.",
    inputSchema: z.object({
      runId: nonEmptyString,
      idempotencyKey: nonEmptyString,
      workspace: nonEmptyString.optional(),
    }).strict(),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (args) => runTool(async () => {
    const workspace = resolveWorkspace(args.workspace, { runId: args.runId });
    const result = await (await getStore(workspace)).checkpoint({
      runId: args.runId,
      idempotencyKey: args.idempotencyKey,
    });
    workspaceBySnapshot.set(result.snapshotId, workspace);
    lastWorkspace = workspace;
    return { ...result, workspace };
  }),
);

server.registerTool(
  "replay_status",
  {
    description: "Return the replay timeline, latest sequence, and integrity status.",
    inputSchema: z.object({ workspace: nonEmptyString.optional() }).strict(),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  (args) => runTool(async () => (await getStore(resolveWorkspace(args.workspace))).status()),
);

server.registerTool(
  "replay_diff",
  {
    description: "Return the before, after, and unified diff for one file in a snapshot.",
    inputSchema: z.object({
      snapshotId: nonEmptyString,
      path: nonEmptyString,
      workspace: nonEmptyString.optional(),
    }).strict(),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  (args) => runTool(async () => (await getStore(resolveWorkspace(args.workspace, { snapshotId: args.snapshotId }))).diff({
    snapshotId: args.snapshotId,
    path: args.path,
  })),
);

server.registerTool(
  "replay_restore",
  {
    description: "Restore one file after explicit user confirmation, with conflict and integrity checks.",
    inputSchema: z.object({
      snapshotId: nonEmptyString,
      path: nonEmptyString,
      expectedCurrentHash: nonEmptyString,
      idempotencyKey: nonEmptyString,
      workspace: nonEmptyString.optional(),
    }).strict(),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  (args) => runTool(async () => (await getStore(resolveWorkspace(args.workspace, { snapshotId: args.snapshotId }))).restore({
    snapshotId: args.snapshotId,
    path: args.path,
    expectedCurrentHash: args.expectedCurrentHash,
    idempotencyKey: args.idempotencyKey,
  })),
);

server.registerTool(
  "replay_open",
  {
    description: "Start the local replay timeline web server and return a one-time browser URL.",
    inputSchema: z.object({ workspace: nonEmptyString.optional() }).strict(),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  (args) => runTool(() => getWebServer(resolveWorkspace(args.workspace))),
);

try {
  await server.connect(new StdioServerTransport());
} catch {
  log("Failed to start the MCP stdio transport.");
  process.exitCode = 1;
}
