import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import {
  containsSensitiveContent,
  fail,
  inspectWorkspaceFile,
  isSensitivePath,
  normalizeRelativePath,
  sha256,
  toReplayError,
} from "./config.mjs";
import {
  atomicWriteFile,
  decryptBuffer,
  encryptBuffer,
  fsyncDirectory,
  hashFile,
  newId,
  readEncryptedJson,
  writeEncryptedFile,
  writeEncryptedJson,
} from "./crypto.mjs";
import { readLimited, validateHash } from "./snapshot.mjs";

const JOURNAL_ID = /^restore_[0-9a-f]{32}$/;
const CHECKPOINT_ID = /^safety_[0-9a-f]{32}$/;
const PHASES = new Set(["prepared", "backup verified", "swapped", "verified", "committed"]);

function validateExpectedHash(value) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    fail("INVALID_PATH", "expectedCurrentHash must be a SHA-256 hash or null");
  }
  return value;
}

async function readCurrent(workspace, normalized, config) {
  if (isSensitivePath(normalized, config.sensitivePatterns)) {
    fail("SENSITIVE_FILE", "sensitive files are not restorable");
  }
  let inspected;
  try {
    inspected = await inspectWorkspaceFile(workspace, normalized);
  } catch (error) {
    if (error?.code === "NOT_FOUND") return { exists: false, hash: null, buffer: null, mode: null };
    throw error;
  }
  const { buffer, stat } = await readLimited(inspected.absolute, config.maxFileBytes);
  if (containsSensitiveContent(buffer)) fail("SENSITIVE_FILE", "sensitive files are not restorable");
  return { exists: true, hash: sha256(buffer), buffer, mode: stat.mode & 0o777 };
}

async function verifyCurrentHash(workspace, normalized, config, expectedHash) {
  const current = await readCurrent(workspace, normalized, config);
  if (current.hash !== expectedHash) fail("CONFLICT", "workspace file changed since the diff was generated");
  return current;
}

export class RestoreEngine {
  constructor({ workspace, dataDir, keys, config, snapshots, appendEvent }) {
    this.workspace = workspace;
    this.dataDir = dataDir;
    this.keys = keys;
    this.config = config;
    this.snapshots = snapshots;
    this.appendEvent = appendEvent;
    this.journalDir = path.join(dataDir, "journals");
    this.safetyDir = path.join(dataDir, "safety");
  }

  journalPath(restoreId) {
    if (typeof restoreId !== "string" || !JOURNAL_ID.test(restoreId)) {
      fail("INVALID_PATH", "restoreId is invalid");
    }
    return path.join(this.journalDir, `${restoreId}.json.enc`);
  }

  safetyPath(checkpointId) {
    if (typeof checkpointId !== "string" || !CHECKPOINT_ID.test(checkpointId)) {
      fail("INVALID_PATH", "checkpointId is invalid");
    }
    return path.join(this.safetyDir, checkpointId);
  }

  async writeJournal(journal) {
    if (!PHASES.has(journal.phase)) fail("INTEGRITY_ERROR", "journal phase is invalid");
    journal.updatedAt = new Date().toISOString();
    await writeEncryptedJson(this.journalPath(journal.restoreId), this.keys, journal, `journal:${journal.restoreId}`);
  }

  async loadJournal(restoreId) {
    const journal = await readEncryptedJson(this.journalPath(restoreId), this.keys, `journal:${restoreId}`);
    if (!journal) fail("NOT_FOUND", "restore journal not found");
    if (journal.restoreId !== restoreId || !PHASES.has(journal.phase)) {
      fail("INTEGRITY_ERROR", "restore journal is invalid");
    }
    validateHash(journal.desiredHash);
    if (journal.originalHash !== null) validateHash(journal.originalHash);
    return journal;
  }

  async listJournals() {
    let names;
    try {
      names = await fs.readdir(this.journalDir);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw toReplayError(error);
    }
    const journals = [];
    for (const name of names) {
      const match = /^(restore_[0-9a-f]{32})\.json\.enc$/.exec(name);
      if (match) journals.push(await this.loadJournal(match[1]));
    }
    return journals;
  }

  async findByKeyHash(keyHash) {
    const journals = await this.listJournals();
    const matches = journals.filter((journal) => journal.keyHash === keyHash && journal.status === "committed");
    if (matches.length > 1) fail("IDEMPOTENCY_CONFLICT", "idempotency key maps to multiple restores");
    return matches[0] ?? null;
  }

  async createSafetyCheckpoint({ restoreId, snapshotId, normalized, current }) {
    const checkpointId = newId("safety");
    const directory = this.safetyPath(checkpointId);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const manifest = {
      schemaVersion: 1,
      id: checkpointId,
      restoreId,
      snapshotId,
      path: normalized,
      existed: current.exists,
      hash: current.hash,
      size: current.buffer?.length ?? 0,
      mode: current.mode,
      createdAt: new Date().toISOString(),
    };
    if (current.exists) {
      const compressed = zlib.gzipSync(current.buffer, { level: 9 });
      const filename = path.join(directory, "content.gz.enc");
      await writeEncryptedFile(filename, this.keys, compressed, `safety:${checkpointId}:content`);
      const stored = await fs.readFile(filename);
      const verified = zlib.gunzipSync(decryptBuffer(this.keys, stored, `safety:${checkpointId}:content`));
      if (sha256(verified) !== current.hash) fail("INTEGRITY_ERROR", "safety checkpoint verification failed");
    }
    await writeEncryptedJson(
      path.join(directory, "manifest.json.enc"),
      this.keys,
      manifest,
      `safety:${checkpointId}:manifest`,
    );
    await fsyncDirectory(directory);
    return checkpointId;
  }

  async verifySafetyCheckpoint(checkpointId, normalized, originalHash) {
    const directory = this.safetyPath(checkpointId);
    const manifest = await readEncryptedJson(
      path.join(directory, "manifest.json.enc"),
      this.keys,
      `safety:${checkpointId}:manifest`,
    );
    if (!manifest || manifest.id !== checkpointId || manifest.path !== normalized || manifest.hash !== originalHash) {
      fail("INTEGRITY_ERROR", "safety checkpoint manifest is invalid");
    }
    if (manifest.existed) {
      const stored = await fs.readFile(path.join(directory, "content.gz.enc"));
      const plaintext = zlib.gunzipSync(decryptBuffer(this.keys, stored, `safety:${checkpointId}:content`));
      if (sha256(plaintext) !== originalHash) fail("INTEGRITY_ERROR", "safety checkpoint content is invalid");
    }
    return manifest;
  }

  async applyFile(normalized, buffer, mode, expectedOriginalHash) {
    const safe = await inspectWorkspaceFile(this.workspace, normalized).catch((error) => {
      if (error?.code === "NOT_FOUND") return null;
      throw error;
    });
    const absolute = safe?.absolute ?? path.resolve(this.workspace, ...normalized.split("/"));
    await verifyCurrentHash(this.workspace, normalized, this.config, expectedOriginalHash);
    const directory = path.dirname(absolute);
    await fs.mkdir(directory, { recursive: true });
    const temporary = path.join(directory, `.${path.basename(absolute)}.agent-replay-${crypto.randomBytes(8).toString("hex")}.tmp`);
    let handle;
    try {
      handle = await fs.open(temporary, "wx", mode ?? 0o600);
      await handle.writeFile(buffer);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await fs.rename(temporary, absolute);
      await fsyncDirectory(directory);
    } catch (error) {
      await handle?.close().catch(() => {});
      await fs.unlink(temporary).catch(() => {});
      throw toReplayError(error);
    }
    const verified = await hashFile(absolute);
    if (verified !== sha256(buffer)) fail("INTEGRITY_ERROR", "restored file verification failed");
  }

  async restore({ snapshotId, path: filePath, expectedCurrentHash, keyHash, requestHash }) {
    const normalized = normalizeRelativePath(filePath);
    const expectedHash = validateExpectedHash(expectedCurrentHash);
    const snapshot = await this.snapshots.loadSnapshot(snapshotId);
    const current = await readCurrent(this.workspace, normalized, this.config);
    if (current.hash !== expectedHash) fail("CONFLICT", "workspace file changed since the diff was generated");
    if (!snapshot.parentId) fail("NOT_FOUND", "snapshot has no restorable before-state");
    const beforeSnapshot = await this.snapshots.loadSnapshot(snapshot.parentId);
    await this.snapshots.verifySnapshotBlobs(snapshot);
    await this.snapshots.verifySnapshotBlobs(beforeSnapshot);
    const { entry, buffer } = await this.snapshots.readSnapshotFile(beforeSnapshot, normalized);
    if (buffer.includes(0)) fail("UNSUPPORTED_PATH", "binary restore is not supported");
    const restoreId = newId("restore");
    const journal = {
      schemaVersion: 1,
      restoreId,
      snapshotId,
      path: normalized,
      originalHash: current.hash,
      desiredHash: entry.hash,
      keyHash,
      requestHash,
      checkpointId: null,
      phase: "prepared",
      status: "in_progress",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      result: null,
    };
    await this.writeJournal(journal);

    journal.checkpointId = await this.createSafetyCheckpoint({
      restoreId,
      snapshotId,
      normalized,
      current,
    });
    await this.verifySafetyCheckpoint(journal.checkpointId, normalized, journal.originalHash);
    journal.phase = "backup verified";
    await this.writeJournal(journal);

    await this.applyFile(normalized, buffer, entry.mode, journal.originalHash);
    journal.phase = "swapped";
    await this.writeJournal(journal);

    const actualHash = await hashFile(path.resolve(this.workspace, ...normalized.split("/")));
    if (actualHash !== journal.desiredHash) fail("INTEGRITY_ERROR", "restored file hash does not match the snapshot");
    journal.phase = "verified";
    await this.writeJournal(journal);

    const event = await this.appendEvent({
      type: "restore_committed",
      data: {
        restoreId,
        checkpointId: journal.checkpointId,
        snapshotId,
        path: normalized,
        hash: journal.desiredHash,
      },
    });
    journal.phase = "committed";
    journal.status = "committed";
    journal.result = {
      status: "restored",
      checkpointId: journal.checkpointId,
      path: normalized,
      hash: journal.desiredHash,
      sequence: event.sequence,
    };
    await this.writeJournal(journal);
    return journal.result;
  }

  async recover() {
    const journals = await this.listJournals();
    for (const journal of journals) {
      if (journal.status === "committed") continue;
      const current = await readCurrent(this.workspace, journal.path, this.config);
      if (journal.phase !== "prepared" && current.hash === journal.desiredHash) {
        if (!journal.checkpointId) fail("INTEGRITY_ERROR", "recovered restore is missing its safety checkpoint");
        await this.verifySafetyCheckpoint(journal.checkpointId, journal.path, journal.originalHash);
        const event = await this.appendEvent({
          type: "restore_recovered",
          data: {
            restoreId: journal.restoreId,
            checkpointId: journal.checkpointId,
            snapshotId: journal.snapshotId,
            path: journal.path,
            hash: journal.desiredHash,
          },
        });
        journal.phase = "committed";
        journal.status = "committed";
        journal.result = {
          status: "restored",
          checkpointId: journal.checkpointId,
          path: journal.path,
          hash: journal.desiredHash,
          sequence: event.sequence,
        };
      } else if (current.hash === journal.originalHash) {
        journal.status = "committed";
        journal.result = { status: "aborted", reason: journal.phase, path: journal.path };
      } else {
        fail("INTEGRITY_ERROR", "incomplete restore found an unexpected workspace state");
      }
      await this.writeJournal(journal);
    }
  }
}

export { validateExpectedHash, readCurrent, verifyCurrentHash };
