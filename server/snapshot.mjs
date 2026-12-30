import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import {
  containsSensitiveContent,
  fail,
  isSensitivePath,
  normalizeRelativePath,
  sha256,
  toReplayError,
} from "./config.mjs";
import {
  atomicWriteFile,
  decryptBuffer,
  encryptBuffer,
  hashFile,
  newId,
  readEncryptedJson,
  writeEncryptedJson,
} from "./crypto.mjs";

const SNAPSHOT_ID = /^snap_[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{64}$/;

function validateSnapshotId(snapshotId) {
  if (typeof snapshotId !== "string" || !SNAPSHOT_ID.test(snapshotId)) {
    fail("INVALID_PATH", "snapshotId is invalid");
  }
  return snapshotId;
}

function validateHash(hash) {
  if (typeof hash !== "string" || !HASH.test(hash)) fail("INTEGRITY_ERROR", "content hash is invalid");
  return hash;
}

function wildcardRegex(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".");
  return new RegExp(`^${escaped}(?:/.*)?$`, "i");
}

function isExcluded(relativePath, excludes) {
  const normalized = relativePath.replaceAll("\\", "/");
  return excludes.some((entry) => {
    const pattern = entry.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/, "");
    if (!pattern) return false;
    if (pattern.includes("*") || pattern.includes("?")) return wildcardRegex(pattern).test(normalized);
    return normalized === pattern || normalized.startsWith(`${pattern}/`)
      || normalized.split("/").includes(pattern);
  });
}

async function readLimited(filename, limit) {
  const handle = await fs.open(filename, "r");
  try {
    const before = await handle.stat();
    if (before.size > limit) fail("STORAGE_ERROR", "file exceeds the configured size limit");
    const chunks = [];
    let total = 0;
    const buffer = Buffer.alloc(64 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > limit) fail("STORAGE_ERROR", "file exceeds the configured size limit");
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) {
      fail("CONFLICT", "workspace file changed while it was being snapshotted");
    }
    return { buffer: Buffer.concat(chunks), stat: after };
  } finally {
    await handle.close();
  }
}

export class SnapshotStore {
  constructor({ workspace, dataDir, keys, config }) {
    this.workspace = workspace;
    this.dataDir = dataDir;
    this.keys = keys;
    this.config = config;
    this.manifestDir = path.join(dataDir, "manifests");
    this.blobDir = path.join(dataDir, "blobs");
  }

  manifestPath(snapshotId) {
    return path.join(this.manifestDir, `${validateSnapshotId(snapshotId)}.json`);
  }

  blobPath(hash) {
    return path.join(this.blobDir, `${validateHash(hash)}.gz`);
  }

  async blobExists(hash) {
    try {
      await fs.access(this.blobPath(hash));
      return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw toReplayError(error);
    }
  }

  async readBlob(hash) {
    validateHash(hash);
    let encrypted;
    try {
      encrypted = await fs.readFile(this.blobPath(hash));
    } catch (error) {
      if (error.code === "ENOENT") fail("INTEGRITY_ERROR", "snapshot blob is missing", error);
      throw toReplayError(error);
    }
    let compressed;
    try {
      compressed = decryptBuffer(this.keys, encrypted, `blob:${hash}`);
      const plaintext = zlib.gunzipSync(compressed);
      if (sha256(plaintext) !== hash) fail("INTEGRITY_ERROR", "snapshot blob hash does not match");
      return plaintext;
    } catch (error) {
      if (error?.code === "INTEGRITY_ERROR") throw error;
      fail("INTEGRITY_ERROR", "snapshot blob is corrupted", error);
    }
  }

  async writeBlob(plaintext) {
    const hash = sha256(plaintext);
    const filename = this.blobPath(hash);
    if (await this.blobExists(hash)) {
      const existing = await this.readBlob(hash);
      if (!existing.equals(plaintext)) fail("INTEGRITY_ERROR", "CAS blob collision detected");
      return { hash, size: plaintext.length, reused: true };
    }
    const compressed = zlib.gzipSync(plaintext, { level: 9 });
    await atomicWriteFile(filename, encryptBuffer(this.keys, compressed, `blob:${hash}`));
    const verified = await this.readBlob(hash);
    if (!verified.equals(plaintext)) fail("INTEGRITY_ERROR", "CAS blob verification failed");
    return { hash, size: plaintext.length, reused: false };
  }

  async createSnapshot({ parentId = null, snapshotId } = {}) {
    const id = snapshotId ?? newId("snap");
    validateSnapshotId(id);
    if (parentId !== null) validateSnapshotId(parentId);
    const files = [];
    let sensitiveCount = 0;
    const sensitivePaths = [];
    let totalBytes = 0;
    let visitedFiles = 0;

    const walk = async (directory, prefix) => {
      let entries;
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch (error) {
        throw toReplayError(error);
      }
      entries.sort((left, right) => left.name.localeCompare(right.name));
      for (const entry of entries) {
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (isExcluded(relativePath, this.config.excludes)) continue;
        const absolute = path.join(directory, entry.name);
        let stat;
        try {
          stat = await fs.lstat(absolute);
        } catch (error) {
          throw toReplayError(error);
        }
        if (stat.isSymbolicLink()) {
          fail("UNSUPPORTED_PATH", "workspace contains a symbolic link or junction");
        }
        if (stat.isDirectory()) {
          await walk(absolute, relativePath);
          continue;
        }
        if (!stat.isFile()) fail("UNSUPPORTED_PATH", "workspace contains an unsupported file type");
        if (stat.nlink > 1) fail("UNSUPPORTED_PATH", "workspace contains a hard-linked file");
        visitedFiles += 1;
        if (visitedFiles > this.config.maxFiles) fail("STORAGE_ERROR", "snapshot file limit exceeded");
        totalBytes += stat.size;
        if (totalBytes > this.config.maxTotalBytes) fail("STORAGE_ERROR", "snapshot total size limit exceeded");
        if (isSensitivePath(relativePath, this.config.sensitivePatterns)) {
          sensitiveCount += 1;
          sensitivePaths.push(relativePath);
          continue;
        }
        if (stat.size > this.config.maxFileBytes) fail("STORAGE_ERROR", "file exceeds the configured size limit");
        const { buffer } = await readLimited(absolute, this.config.maxFileBytes);
        if (containsSensitiveContent(buffer)) {
          sensitiveCount += 1;
          sensitivePaths.push(relativePath);
          continue;
        }
        const blob = await this.writeBlob(buffer);
        files.push({
          path: relativePath,
          hash: blob.hash,
          size: blob.size,
          mode: stat.mode & 0o777,
          type: "file",
        });
      }
    };

    await walk(this.workspace, "");
    files.sort((left, right) => left.path.localeCompare(right.path));
    const manifest = {
      schemaVersion: 1,
      id,
      parentId,
      workspaceHash: sha256(this.workspace.toLowerCase?.() ?? this.workspace),
      createdAt: new Date().toISOString(),
      files,
      fileCount: files.length,
      sensitiveCount,
      totalBytes,
    };
    await writeEncryptedJson(this.manifestPath(id), this.keys, manifest, `manifest:${id}`);
    const verified = await this.loadSnapshot(id);
    if (verified.fileCount !== files.length || verified.sensitiveCount !== sensitiveCount) {
      fail("INTEGRITY_ERROR", "snapshot manifest verification failed");
    }
    Object.defineProperty(manifest, "sensitivePaths", { value: sensitivePaths, enumerable: false });
    return manifest;
  }

  validateManifest(manifest) {
    if (!manifest || manifest.schemaVersion !== 1 || !SNAPSHOT_ID.test(manifest.id)
        || typeof manifest.workspaceHash !== "string" || !Array.isArray(manifest.files)) {
      fail("INTEGRITY_ERROR", "snapshot manifest is invalid");
    }
    const seen = new Set();
    for (const file of manifest.files) {
      if (!file || typeof file.path !== "string" || seen.has(file.path)) {
        fail("INTEGRITY_ERROR", "snapshot manifest contains an invalid file entry");
      }
      seen.add(file.path);
      normalizeRelativePath(file.path);
      validateHash(file.hash);
      if (!Number.isSafeInteger(file.size) || file.size < 0 || file.type !== "file") {
        fail("INTEGRITY_ERROR", "snapshot manifest file metadata is invalid");
      }
      if (isSensitivePath(file.path, this.config.sensitivePatterns)) {
        fail("INTEGRITY_ERROR", "snapshot manifest contains a sensitive path");
      }
    }
    if (manifest.fileCount !== manifest.files.length
        || !Number.isSafeInteger(manifest.sensitiveCount) || manifest.sensitiveCount < 0) {
      fail("INTEGRITY_ERROR", "snapshot manifest totals are invalid");
    }
    return manifest;
  }

  async loadSnapshot(snapshotId) {
    validateSnapshotId(snapshotId);
    const manifest = await readEncryptedJson(this.manifestPath(snapshotId), this.keys, `manifest:${snapshotId}`);
    if (!manifest) fail("NOT_FOUND", "snapshot not found");
    if (manifest.id !== snapshotId) fail("INTEGRITY_ERROR", "snapshot id does not match its manifest");
    return this.validateManifest(manifest);
  }

  async listSnapshots() {
    let names;
    try {
      names = await fs.readdir(this.manifestDir);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw toReplayError(error);
    }
    const snapshots = [];
    for (const name of names) {
      const match = /^(snap_[0-9a-f]{32})\.json$/.exec(name);
      if (match) snapshots.push(await this.loadSnapshot(match[1]));
    }
    snapshots.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    return snapshots;
  }

  async readSnapshotFile(snapshot, relativePath) {
    const normalized = normalizeRelativePath(relativePath);
    if (isSensitivePath(normalized, this.config.sensitivePatterns)) {
      fail("SENSITIVE_FILE", "sensitive files are not restorable");
    }
    const entry = snapshot.files.find((file) => file.path === normalized);
    if (!entry) fail("NOT_FOUND", "file is not present in the snapshot");
    const buffer = await this.readBlob(entry.hash);
    if (buffer.length !== entry.size || sha256(buffer) !== entry.hash) {
      fail("INTEGRITY_ERROR", "snapshot file metadata does not match its blob");
    }
    return { entry, buffer };
  }

  async verifySnapshotBlobs(snapshot) {
    for (const file of snapshot.files) {
      const buffer = await this.readBlob(file.hash);
      if (buffer.length !== file.size || sha256(buffer) !== file.hash) {
        fail("INTEGRITY_ERROR", "snapshot file metadata does not match its blob");
      }
    }
  }
}

export function compareSnapshots(before, after) {
  const beforeFiles = new Map((before?.files ?? []).map((file) => [file.path, file]));
  const afterFiles = new Map((after?.files ?? []).map((file) => [file.path, file]));
  const suppressedPaths = new Set(after?.sensitivePaths ?? []);
  const paths = new Set([...beforeFiles.keys(), ...afterFiles.keys()]);
  const changes = [];
  for (const filePath of [...paths].sort()) {
    if (suppressedPaths.has(filePath)) continue;
    const previous = beforeFiles.get(filePath);
    const next = afterFiles.get(filePath);
    if (!previous && next) {
      changes.push({ path: filePath, type: "added", beforeHash: null, afterHash: next.hash });
    } else if (previous && !next) {
      changes.push({ path: filePath, type: "deleted", beforeHash: previous.hash, afterHash: null });
    } else if (previous.hash !== next.hash) {
      changes.push({ path: filePath, type: "modified", beforeHash: previous.hash, afterHash: next.hash });
    }
  }
  return changes;
}

export { validateSnapshotId, validateHash, isExcluded, readLimited, hashFile };
