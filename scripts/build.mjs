import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  absWorkingDir: root,
  entryPoints: ["server/index.mjs"],
  outfile: "server/dist/index.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  minify: false,
  sourcemap: false,
  logLevel: "info",
});

const webOutput = resolve(root, "server", "dist", "web");
await mkdir(webOutput, { recursive: true });
for (const filename of ["index.html", "styles.css", "app.mjs", "favicon.svg"]) {
  await copyFile(
    resolve(root, "server", "web", filename),
    resolve(webOutput, filename),
  );
}

console.log("Built server/dist/index.mjs");
