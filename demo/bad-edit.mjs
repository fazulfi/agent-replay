import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const demoRoot = dirname(fileURLToPath(import.meta.url));
const workspaceFile = resolve(demoRoot, "workspace", "greeting.txt");
const expectedFile = resolve(demoRoot, "expected", "greeting.txt");
const badContent = "This greeting was changed by the deterministic bad edit.\n";

const [current, expected] = await Promise.all([
  readFile(workspaceFile),
  readFile(expectedFile),
]);

if (!current.equals(expected) && !current.equals(Buffer.from(badContent))) {
  throw new Error(
    "Demo workspace was modified outside the fixture. Restore demo/workspace/greeting.txt before running the bad edit.",
  );
}

await writeFile(workspaceFile, badContent, "utf8");
console.log(`Bad edit applied: ${workspaceFile}`);
