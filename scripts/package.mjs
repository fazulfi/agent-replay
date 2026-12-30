import { createHash } from "node:crypto";
import { access, lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = resolve(root, "release");
const pluginRoot = "agent-replay";
const expectedVersion = "0.1.0";
const excludedSegments = new Set([
  "node_modules",
  "tests",
  ".git",
  "release",
  ".github",
  ".stepcode",
  ".playwright-mcp",
  ".agent-replay",
  "coverage",
]);

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < table.length; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data) {
  let value = 0xffffffff;
  for (const byte of data) {
    value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function assertSafeEntryName(name) {
  const parts = name.split("/");
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
  if (
    !name ||
    name.includes("\\") ||
    name.startsWith("/") ||
    /^[a-z]:/i.test(name) ||
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        part.endsWith(" ") ||
        part.endsWith(".") ||
        reserved.test(part),
    )
  ) {
    throw new Error(`Unsafe ZIP entry name: ${name}`);
  }
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function isExcluded(relativePath) {
  const parts = relativePath.split("/");
  if (parts.some((part) => excludedSegments.has(part))) return true;
  if (parts[0] === "docs" && parts[1] === "evidence") {
    return relativePath !== "docs/evidence" && relativePath !== "docs/evidence/README.md";
  }
  return parts.includes(".DS_Store") || parts.some((part) => part.endsWith(".log"));
}

async function collectFiles(absolutePath, relativePath, files) {
  if (isExcluded(relativePath)) return;
  const info = await lstat(absolutePath);
  if (info.isSymbolicLink()) {
    throw new Error(`Refusing to package symbolic link: ${relativePath}`);
  }
  if (info.isDirectory()) {
    const names = await readdir(absolutePath);
    names.sort((left, right) => left.localeCompare(right));
    for (const name of names) {
      await collectFiles(
        resolve(absolutePath, name),
        relativePath ? `${relativePath}/${name}` : name,
        files,
      );
    }
    return;
  }
  if (!info.isFile()) {
    throw new Error(`Refusing to package non-regular file: ${relativePath}`);
  }
  assertSafeEntryName(relativePath);
  files.push({ relativePath, data: await readFile(absolutePath) });
}

async function loadPackageFiles() {
  const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  const manifest = JSON.parse(await readFile(resolve(root, "step.plugin.json"), "utf8"));
  if (packageJson.version !== expectedVersion || manifest.version !== expectedVersion) {
    throw new Error(`Expected package and manifest version ${expectedVersion}`);
  }
  if (manifest.id !== "agent-replay") {
    throw new Error("Expected manifest id agent-replay");
  }
  if (!(await exists(resolve(root, "server", "dist", "index.mjs")))) {
    throw new Error("Missing server/dist/index.mjs. Run npm run build first.");
  }

  const roots = [
    "README.md",
    "LICENSE",
    "PLAN.md",
    "step.plugin.json",
    "package.json",
    "package-lock.json",
    "server/dist",
    "skills",
    "commands",
    "demo",
    "docs",
  ];
  const files = [];
  for (const relativePath of roots) {
    await collectFiles(resolve(root, relativePath), relativePath, files);
  }
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  return files;
}

function createZip(entries) {
  if (entries.length > 0xffff) {
    throw new Error("ZIP64 is not supported: too many entries");
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let centralSize = 0;

  for (const entry of entries) {
    assertSafeEntryName(entry.name);
    const name = Buffer.from(entry.name, "utf8");
    const compressed = deflateRawSync(entry.data, { level: 9 });
    const checksum = crc32(entry.data);
    if (compressed.length > 0xffffffff || entry.data.length > 0xffffffff) {
      throw new Error(`ZIP64 is not supported: ${entry.name} is too large`);
    }

    const local = Buffer.allocUnsafe(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.allocUnsafe(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + compressed.length;
    centralSize += central.length + name.length;
  }

  if (offset > 0xffffffff || centralSize > 0xffffffff) {
    throw new Error("ZIP64 is not supported: archive is too large");
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.allocUnsafe(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, end]);
}

function verifyZip(buffer, expectedEntries) {
  const endOffset = buffer.length - 22;
  if (endOffset < 0 || buffer.readUInt32LE(endOffset) !== 0x06054b50) {
    throw new Error("ZIP verification failed: missing end record");
  }

  const count = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (count !== expectedEntries.length || centralOffset + centralSize !== endOffset) {
    throw new Error("ZIP verification failed: central directory mismatch");
  }

  let cursor = centralOffset;
  for (const expected of expectedEntries) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("ZIP verification failed: invalid central header");
    }
    const checksum = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    if (name !== expected.name) {
      throw new Error(`ZIP verification failed: unexpected entry ${name}`);
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`ZIP verification failed: invalid local header for ${name}`);
    }

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const data = inflateRawSync(
      buffer.subarray(dataOffset, dataOffset + compressedSize),
    );
    if (
      data.length !== uncompressedSize ||
      crc32(data) !== checksum ||
      !data.equals(expected.data)
    ) {
      throw new Error(`ZIP verification failed: corrupt entry ${name}`);
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
}

async function main() {
  const files = await loadPackageFiles();
  const checksumLines = files.map(
    (file) => `${sha256(file.data)}  ${file.relativePath}`,
  );
  const checksumData = Buffer.from(`${checksumLines.join("\n")}\n`, "utf8");
  const entries = [
    ...files.map((file) => ({
      name: `${pluginRoot}/${file.relativePath}`,
      data: file.data,
    })),
    { name: `${pluginRoot}/SHA256SUMS`, data: checksumData },
  ];

  const archiveName = `agent-replay-${expectedVersion}.zip`;
  const archivePath = resolve(releaseDir, archiveName);
  const sumsPath = resolve(releaseDir, "SHA256SUMS");
  if ((await exists(archivePath)) || (await exists(sumsPath))) {
    throw new Error("Release output already exists. Remove it before packaging again.");
  }

  const archive = createZip(entries);
  verifyZip(archive, entries);
  await mkdir(releaseDir, { recursive: true });
  await writeFile(archivePath, archive, { flag: "wx" });
  await writeFile(
    sumsPath,
    `${sha256(archive)}  ${archiveName}\n`,
    { encoding: "utf8", flag: "wx" },
  );

  console.log(`Packaged ${archivePath}`);
  console.log(`SHA256 ${sha256(archive)}`);
  console.log(`Wrote ${sumsPath}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
