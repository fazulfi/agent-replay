# Core Contract

`server/core.mjs` exports a `ReplayStore` class and helper `createReplayStore`.

```js
const store = await createReplayStore({ workspace, dataDir, key });
await store.init();

const begun = await store.begin({ sessionId, idempotencyKey });
// { runId, snapshotId, sequence, status: "recording" }

const checked = await store.checkpoint({ runId, idempotencyKey });
// { runId, snapshotId, sequence, status: "checkpointed", changes: [...] }

const status = await store.status();
// { workspace, lastSequence, integrity: "ok", runs: [...] }

const diff = await store.diff({ snapshotId, path });
// { path, before, after, unified, restorable, currentHash,
//   expectedCurrentHash }

const restored = await store.restore({
  snapshotId,
  path,
  expectedCurrentHash,
  idempotencyKey,
});
// { status: "restored", checkpointId, path, hash, sequence }
```

## Errors

Throw `Error` with a stable `code` property:

- `INVALID_PATH`
- `UNSUPPORTED_PATH`
- `SENSITIVE_FILE`
- `NOT_FOUND`
- `CONFLICT`
- `INTEGRITY_ERROR`
- `ENCRYPTION_UNAVAILABLE`
- `IDEMPOTENCY_CONFLICT`
- `RUN_NOT_FOUND`
- `RUN_CLOSED`
- `STORAGE_ERROR`

## Invariants

- Data dir is outside workspace and resolved with `realpath`.
- Sensitive files are never persisted or restored.
- Restore requires `expectedCurrentHash`, creates a safety checkpoint, journals
  phases, and verifies the result.
- All persisted records are encrypted at rest.
- Audit chain has monotonic sequence, hash-chain, MAC, and signed head anchor.

## MCP workspace resolution

- Every tool accepts an optional absolute `workspace` argument.
- Resolution order: explicit argument, `AGENT_REPLAY_WORKSPACE`, run/snapshot
  mapping, project-local `.stepcode/plugins/agent-replay` detection, last
  workspace, then process cwd.
- A global install under `~/.stepcode/plugins/agent-replay` must receive an
  explicit workspace or create a run first; otherwise the server fails closed
  instead of snapshotting the plugin directory.
