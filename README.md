# Agent Replay

Agent Replay is a local-only Step Code plugin that gives Step 5 a workspace
timeline and selective, single-file restore. Step 5 creates a checkpoint before
risky multi-file work, checkpoints the result, explains diffs, and restores one
file only after explicit user confirmation.

## Demo video

Watch [Agent Replay — Undo One File, Not Your Whole
Workspace](https://youtu.be/NN6EhQJI5ww) on YouTube. The 112-second walkthrough
uses actual Step 5 trace data and product screenshots with English narration.

## Hackathon fit

- **User value (30):** recover from a bad agent edit without losing unrelated
  work or reverting the whole conversation.
- **Completeness (30):** explicit begin/checkpoint, diff, conflict rejection,
  safety checkpoint, journal, verification, and reproducible demo.
- **Step 5 contribution (25):** Step 5 decides when to checkpoint, explains the
  diff in natural language, asks for confirmation, and calls restore. Without
  Step 5, the user would have to operate raw checkpoint tools and read JSON.
- **Step Code workflow (15):** the plugin runs inside Step Code and uses its
  MCP, skill, command, and Browser panel.

The walkthrough uses two inputs: first a risky edit that Step 5 checkpoints,
then a natural-language request to inspect and restore `greeting.txt` after
confirmation.

## The problem

A coding agent can change many files in one task. Step Code's built-in `/undo`
handles the latest turn and tracked file operations, but it is not a durable
multi-checkpoint timeline for every workspace edit. Shell writes and untracked
files are especially easy to miss.

Agent Replay adds an explicit recovery workflow:

1. `replay_begin` records the before-state.
2. `replay_checkpoint` records the after-state and closes the run.
3. `replay_status` and `replay_diff` explain what changed.
4. `replay_restore` restores one confirmed file with a safety checkpoint,
   conflict check, journal, `fsync`, and verification.

## Requirements

- Step Code desktop with declarative plugin import and MCP support.
- Node.js 20 or 22 for the bundled local server.
- A local workspace containing only files you are comfortable snapshotting.

The plugin runtime makes no outbound network calls and needs no account, cloud
service, payment, or API key.

## Install from ZIP

A maintainer builds the self-contained archive with:

```bash
npm install
npm run build
npm test
npm run smoke
npm run package
```

The package command writes:

```text
release/agent-replay-0.1.0.zip
release/SHA256SUMS
```

The ZIP contains one `agent-replay/` plugin root, the bundled server, manifest,
skill, command, documentation, demo, and checksums. It excludes `node_modules`,
`tests`, and `.git`.

To install:

1. Verify the archive digest against `release/SHA256SUMS`.
2. In Step Code, open **Plugins → New → Import plugin**.
3. Choose `release/agent-replay-0.1.0.zip` and review the import notice.
4. Restart Step Code if prompted.
5. Run `/mcp` and confirm the `agent-replay` server and its tools are available.

Do not run `npm install` inside the imported plugin. The server and MCP SDK are
already bundled into `server/dist/index.mjs`.

## Use `/replay`

Type `/replay` in Step Code. Step 5 calls `replay_open`, then tells you to press
`Ctrl+T` to open the Browser panel. Open the returned `127.0.0.1` URL and enter
the one-time code if requested. The command does not claim to open the panel
automatically.

## Demo

The fixture in [`demo/`](demo/README.md) is a tiny deterministic workspace with
a bad edit script and an expected restored file.

1. Open or copy `demo/workspace/` as the workspace you want to protect.
2. Ask Step 5 to call `replay_begin` before a risky edit.
3. From the repository root, run `node demo/bad-edit.mjs`.
4. Ask Step 5 to call `replay_checkpoint`, then `replay_status` and
   `replay_diff` for `greeting.txt`.
5. Ask Step 5 to restore `greeting.txt` to the before-state. Confirm the exact
   path and target checkpoint when prompted.
6. Run `node demo/verify-restore.mjs` and confirm it reports the expected hash.

The bad edit changes only `demo/workspace/greeting.txt`. The expected original
is stored at `demo/expected/greeting.txt`.

## Security model

- **Local only:** no cloud sync, account, payment, telemetry, or outbound
  network calls are made by the plugin runtime.
- **Secret exclusion:** sensitive paths and detected sensitive content are not
  persisted and are non-restorable.
- **Fail closed:** unsupported Windows path types, corrupted data, missing
  encryption support, and invalid integrity state stop the operation.
- **Restore safety:** restore requires the expected current hash, creates a
  safety checkpoint, checks for external edits, journals each phase, calls
  `fsync`, and verifies the result.
- **Explicit consent:** Step 5 must obtain user confirmation for the exact file
  and target checkpoint before calling `replay_restore`.
- **Local UI:** the timeline binds to `127.0.0.1` and uses a short-lived,
  single-use access code. It does not load third-party assets.

This design protects against accidental edits, truncation, corrupted snapshots,
and rollback to an older state. It does not defend against a malicious process
running with the same Windows user's full shell privileges.

## Limitations

- Checkpoints are explicit; Agent Replay does not automatically capture every
  shell or untracked write.
- Restore is limited to one supported text file at a time.
- Binary restore, multi-file restore, export, cloud sync, and force restore are
  outside the MVP.
- A file changed outside Agent Replay after a checkpoint is rejected on restore.
  Create a new checkpoint and confirm again; there is no force bypass.
- Sensitive files are intentionally unavailable for diff and restore.
- Node.js 20 or 22 must be available to launch the bundled server.

## Evidence and validation

Runtime claims require command output, logs, screenshots, and a clean ZIP
import. See the [evidence checklist](docs/evidence/README.md) and
[documentation index](docs/README.md) for required artifacts and current pending
checks. A successful build or archive inspection alone is not proof that the
plugin works in Step Code.
