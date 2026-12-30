---
name: agent-replay
description: Create workspace checkpoints with Agent Replay before risky multi-file work, checkpoint after edits, explain timeline diffs, and restore one file only after explicit user confirmation. Use when the user asks to checkpoint, replay, inspect changes, roll back, or restore a file.
---

# Agent Replay

Use the local Agent Replay MCP tools to make risky work recoverable. These tools
record explicit checkpoints; they do not watch every shell write automatically.

## When to use this skill

Use this workflow when:

- A task will edit multiple files or make a broad, hard-to-reverse change.
- The user asks for a checkpoint before work starts.
- The user asks what changed between checkpoints.
- The user asks to roll back, replay, or restore one file.

Do not use it for a read-only question or a trivial single-file edit when the
user does not want a checkpoint.

## Safety rules

- Never call `replay_restore` without explicit user confirmation for the exact
  file and target checkpoint.
- Never retry a failed or conflicting restore with a force option. Agent Replay
  has no force-restore path.
- Treat sensitive paths and content as non-restorable. Do not copy their
  contents into prompts, logs, or summaries.
- If `replay_begin` fails, stop before risky edits and tell the user that no
  safety checkpoint was created. Ask whether they want to continue without one.
- Use a unique `idempotencyKey` for each logical operation. Reuse the same key
  only when retrying that identical operation after an uncertain response.

## Workflow

### 1. Begin before risky work

Call `replay_begin` before creating or changing files.

Arguments:

- `sessionId`: the current Step Code session identifier when available;
  otherwise use a stable, non-secret identifier for this conversation.
- `idempotencyKey`: a unique key for this begin operation.
- `workspace`: the current absolute workspace path. Project-local installs
  under `.stepcode/plugins/agent-replay` are auto-detected, but pass this
  explicitly when the plugin is installed globally or the path is uncertain.

Report the returned `runId`. Keep it for the matching checkpoint call.

### 2. Checkpoint after the work

After the edits are complete, call `replay_checkpoint` with:

- `runId`: the value returned by `replay_begin`.
- `idempotencyKey`: a new unique key for this checkpoint operation.

Report the returned checkpoint `snapshotId`, status, and changed paths. If the
checkpoint fails, say that the after-state was not recorded; do not claim the
work is recoverable.

### 3. Explain the timeline

When the user asks what changed, call `replay_status` first. Summarize the
workspace, integrity state, runs, and checkpoints.

Then call `replay_diff` for each relevant file with:

- `snapshotId`: the checkpoint whose change the user wants explained.
- `path`: the workspace-relative file path.

Explain the before/after behavior in your own words. Do not paste sensitive
content or claim a file is restorable when the diff says otherwise.

### 4. Restore only after confirmation

Before requesting confirmation, call `replay_status` and a fresh `replay_diff`
for the target file. Show the user:

- the exact workspace-relative path;
- the target checkpoint and its `snapshotId`;
- what will be replaced and what will remain unchanged;
- the current hash and any conflict or non-restorable warning.

Ask for explicit confirmation, for example:

> Restore `src/example.mjs` to checkpoint `<snapshotId>`? This replaces the
> current file after creating a safety checkpoint. Other files are not changed.

Only after the user confirms that exact action, call `replay_restore` with:

- `snapshotId`: the confirmed checkpoint whose before-state should be restored.
- `path`: the confirmed workspace-relative path.
- `expectedCurrentHash`: the hash returned by the fresh diff.
- `idempotencyKey`: a new unique key for this restore operation.

Verify the returned status and hash, then tell the user the result. If the tool
returns `CONFLICT`, `SENSITIVE_FILE`, `UNSUPPORTED_PATH`, `INTEGRITY_ERROR`, or
another error, stop and report it. A conflict requires a new checkpoint and a
new explicit confirmation; never bypass it.

## Opening the timeline

When the user invokes `/replay`, call `replay_open`. Tell the user to press
`Ctrl+T` to open the Step Code Browser panel, then provide the returned local
URL and one-time code if prompted. Do not claim the panel opened automatically.
Pass the current absolute `workspace` when the plugin is installed globally or
when no run has been created in this MCP process yet.

## Example requests

- "Checkpoint this workspace before you refactor the parser and its tests."
- "What changed between the last two Agent Replay checkpoints?"
- "Show me the diff for `src/greet.mjs`, then ask before restoring it."
