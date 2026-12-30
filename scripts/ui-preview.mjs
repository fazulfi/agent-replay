import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReplayStore } from "../server/core.mjs";
import { startWebServer } from "../server/web-server.mjs";

const root = await mkdtemp(join(tmpdir(), "agent-replay-ui-"));
const workspace = join(root, "workspace");
const dataDir = join(root, "data");
const anchorDir = join(root, "anchors");
const key = "11".repeat(32);

await mkdir(workspace, { recursive: true });
await mkdir(dataDir, { recursive: true });
await mkdir(anchorDir, { recursive: true });
await writeFile(join(workspace, "greeting.txt"), "Hello from Agent Replay!\n", "utf8");
await writeFile(join(workspace, "README.md"), "# Demo workspace\n\nThis file is unchanged.\n", "utf8");

const store = createReplayStore({ workspace, dataDir, anchorDir, key });
await store.init();
const begun = await store.begin({ sessionId: "ui-preview", idempotencyKey: "ui-begin" });
await writeFile(join(workspace, "greeting.txt"), "This greeting was changed by the deterministic bad edit.\n", "utf8");
const checked = await store.checkpoint({ runId: begun.runId, idempotencyKey: "ui-checkpoint" });

const web = await startWebServer({ store, port: 4318, idleTimeoutMs: 60 * 60 * 1000 });
console.log(JSON.stringify({ url: web.url, code: web.code, workspace, dataDir, snapshotId: checked.snapshotId }));

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await web.close();
  await rm(root, { recursive: true, force: true });
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
