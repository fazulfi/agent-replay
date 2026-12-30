# Agent Replay demo

This fixture is deterministic and local-only. It does not initialize Git or make
network calls.

## Files

- `workspace/greeting.txt`: the file used in the demo.
- `expected/greeting.txt`: the exact content expected after restore.
- `bad-edit.mjs`: changes only `workspace/greeting.txt` to a known bad value.
- `verify-restore.mjs`: fails unless the workspace file matches the expected
  content, then prints its SHA-256 digest.

## Run the demo

1. Open `demo/workspace/` as the Step Code workspace.
2. Ask Step 5 to call `replay_begin` before a risky edit.
3. From the repository root, run:

   ```bash
   node demo/bad-edit.mjs
   ```

4. Ask Step 5 to call `replay_checkpoint`, then `replay_status` and
   `replay_diff` for `greeting.txt`.
5. Ask Step 5 to restore `greeting.txt` to the before-state. Confirm the exact
   path and target checkpoint when prompted.
6. Verify the result:

   ```bash
   node demo/verify-restore.mjs
   ```

Expected output ends with the SHA-256 of the original `greeting.txt`. The demo
passes only when the bad edit has been replaced by the expected content.
