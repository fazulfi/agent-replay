import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const demoRoot = dirname(fileURLToPath(import.meta.url));
const workspaceFile = resolve(demoRoot, "workspace", "greeting.txt");
const expectedFile = resolve(demoRoot, "expected", "greeting.txt");

const [actual, expected] = await Promise.all([
  readFile(workspaceFile),
  readFile(expectedFile),
]);

if (!actual.equals(expected)) {
  throw new Error("Restore verification failed: greeting.txt does not match the expected content.");
}

const hash = createHash("sha256").update(actual).digest("hex");
console.log(`Restore verified: greeting.txt`);
console.log(`SHA256: ${hash}`);
