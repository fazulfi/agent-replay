# Evidence

Runtime claims require concrete command output, logs, screenshots, and clean
import evidence. No secrets or private workspace content are stored here.

## Environment

- Date: 2026-12-30
- OS: Windows
- Node.js: `v24.14.1`
- npm: `11.11.0`
- Step Code: `1.1.3`
- Model available for E2E: `step/step-5`

## Validation status

| Item              | Status  | Evidence                                                                  |
| ----------------- | ------- | ------------------------------------------------------------------------- |
| Install           | PASS    | `npm install` completed; 0 vulnerabilities                                |
| Build             | PASS    | `npm run build`; `server/dist/index.mjs` about 1.4 MB                     |
| Tests             | PASS    | `npm test`; 51 passed, 0 failed                                           |
| Smoke             | PASS    | `npm run smoke`; six tools, begin/checkpoint/status/diff/restore verified |
| Package           | PASS    | `npm run package`; ZIP and `SHA256SUMS` created                           |
| Archive integrity | PASS    | 25 entries, one root, CRC ok, no `node_modules`/tests/`.git`              |
| Clean import      | PASS    | Extracted into `.stepcode/plugins/agent-replay`; no `node_modules`        |
| Step 5 E2E        | PASS    | Real `step -p --model step-5` trace completed begin through restore       |
| Desktop UI        | PASS    | `ui/final-desktop.png`, `ui/final-restore-dialog.png`                     |
| Narrow UI         | PASS    | `ui/final-narrow.png`                                                     |
| Dark theme        | PASS    | `ui/after-dark-desktop.png`                                               |
| Keyboard/dialog   | PASS    | Focus handoff and Escape verified with Playwright                         |
| Security review   | PASS    | Read-only review; blocker/high findings remediated                        |
| Demo video        | PENDING | Manual YouTube upload required before 2027-01-06 15:00 UTC                |

## Commands and results

### Install — PASS

```bash
npm install
```

Result: dependencies installed, audit completed, 0 vulnerabilities.

### Build — PASS

```bash
npm run build
```

Relevant output:

```text
server\dist\index.mjs  1.4mb
Built server/dist/index.mjs
```

### Tests — PASS

```bash
npm test
```

Result:

```text
tests 51
pass 51
fail 0
skipped 0
```

Coverage includes path traversal, symlink/junction/hardlink/ADS rejection,
secret exclusion, corrupted blobs/manifests, audit truncation/rollback, external
edit conflicts, idempotency, and crash recovery after every journal/safety
mutation.

### Clean import and Step 5 E2E — PASS

The final ZIP was extracted into a clean workspace at
`.stepcode/plugins/agent-replay` without `node_modules`. Step Code `1.1.3`
loaded all six MCP tools. A real `step -p --model step-5` run then completed:

```text
replay_begin -> write_file -> replay_checkpoint -> replay_status
-> replay_diff -> replay_restore -> read_file -> replay_status
```

The first restore attempt used the before-snapshot and returned `NOT_FOUND`.
Step 5 corrected the target to the after-checkpoint snapshot and restored
successfully. Final content hash matched the before-state:

```text
before:   c31d5bfda3147a2d619c4bdcb5ba1c4f49316a9ea753bed8c4902869ee5ba0b7
bad edit: d5e4b9c0984d58412b59d6da10239708719e58a24d389ad7d3ecda0639ef9397
restored: c31d5bfda3147a2d619c4bdcb5ba1c4f49316a9ea753bed8c4902869ee5ba0b7
```

The concise trace is `logs/step5-e2e-clean.txt`.

### MCP smoke — PASS

```bash
npm run smoke
```

Relevant output:

```text
Initialized MCP server: {"name":"agent-replay","version":"0.1.0"}
Listed tools: replay_begin, replay_checkpoint, replay_diff, replay_open, replay_restore, replay_status
Status integrity: ok
Diff verified: before -> bad edit
SMOKE PASS: begin/checkpoint/status/diff/restore verified
```

### UI screenshots — PASS

Files:

- `ui/final-desktop.png` — 1440×900 light theme.
- `ui/final-narrow.png` — 390×844 narrow viewport.
- `ui/final-restore-dialog.png` — destructive confirmation with checkpoint and
  workspace context.
- `ui/after-dark-desktop.png` — dark theme.
- `ui/before-*.png` and `ui/after-*.png` — before/after polish evidence.

The restore dialog names the exact file, checkpoint, workspace, operation,
conflict state, and safety checkpoint. Focus moves into the dialog, Escape
closes it, and focus returns to the triggering control.

## Pending manual submission steps

1. Record a public or unlisted YouTube walkthrough, maximum three minutes, with
   English narration or captions.
2. Show two inputs: a risky edit that Step 5 checkpoints, then a request to
   inspect and restore `greeting.txt` after confirmation.
3. Put the YouTube link near the top of `README.md` before **2027-01-06 15:00
   UTC**.
4. Keep the repo and video accessible until **2027-01-08 15:00 UTC**.
