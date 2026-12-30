import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  DEFAULT_CONFIG,
  canonicalJson,
  fail,
  isInside,
  normalizeConfig,
  pathsOverlap,
  resolveDataDir,
  sha256,
  toReplayError,
} from "./config.mjs";
import {
  atomicWriteFile,
  decryptJson,
  deriveKeys,
  encryptJson,
  fsyncDirectory,
  newId,
  readEncryptedJson,
  signAuditEvent,
  verifyAuditEvent,
  writeEncryptedJson,
} from "./crypto.mjs";
import { AnchorStore, loadOrCreateKey } from "./key-store.mjs";
import { SnapshotStore, compareSnapshots, validateSnapshotId } from "./snapshot.mjs";
import { buildDiff } from "./diff.mjs";
import { RestoreEngine, validateExpectedHash } from "./restore.mjs";

const GENESIS_HASH = "0".repeat(64);
const RUN_ID = /^run_[0-9a-f]{32}$/;

function requiredString(value, name, maxLength = 512) {
  if (typeof value !== "string" || value.trim() === "" || value.length > maxLength) {
    fail("INVALID_PATH", `${name} must be a non-empty string of at most ${maxLength} characters`);
  }
  return value;
}

function processIsAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function serializableConfig(config) {
  const { sensitivePatterns: _sensitivePatterns, ...rest } = config;
  return rest;
}

export class ReplayStore {
  constructor(options = {}) {
    this.options = options;
    this.initialized = false;
    this.initPromise = null;
    this.queue = Promise.resolve();
    this.instanceId = newId("instance");
    this.lockToken = null;
  }

  async init() {
    if (this.initialized) return this;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._initialize().catch((error) => {
      this.initPromise = null;
      throw toReplayError(error);
    });
    return this.initPromise;
  }

  async _initialize() {
    const resolved = await resolveDataDir(this.options);
    this.workspace = resolved.workspace;
    this.dataDir = resolved.dataDir;
    this.anchorDir = resolved.anchorDir;
    this.storeId = resolved.storeId;
    this.usedFallback = resolved.usedFallback;

    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    const realDataDir = await fs.realpath(this.dataDir);
    if (pathsOverlap(this.workspace, realDataDir)) {
      fail("INVALID_PATH", "data directory resolves inside the workspace");
    }
    this.dataDir = realDataDir;

    await fs.mkdir(this.anchorDir, { recursive: true, mode: 0o700 });
    const realAnchorDir = await fs.realpath(this.anchorDir);
    if (pathsOverlap(this.workspace, realAnchorDir) || pathsOverlap(this.dataDir, realAnchorDir)) {
      fail("INVALID_PATH", "anchor directory resolves inside workspace or data storage");
    }
    this.anchorDir = realAnchorDir;

    for (const directory of ["blobs", "manifests", "runs", "idempotency", "journals", "safety"]) {
      await fs.mkdir(path.join(this.dataDir, directory), { recursive: true, mode: 0o700 });
    }

    const loadedKey = await loadOrCreateKey({ dataDir: this.dataDir, key: this.options.key });
    this.keySource = loadedKey.source;
    this.keys = deriveKeys(loadedKey.key);
    this.anchorStore = new AnchorStore({
      anchorDir: this.anchorDir,
      storeId: this.storeId,
      keys: this.keys,
      useDpapi: loadedKey.source === "dpapi",
    });

    this.configPath = path.join(this.dataDir, "config.json.enc");
    const storedConfig = await readEncryptedJson(this.configPath, this.keys, "config");
    if (storedConfig && storedConfig.schemaVersion > DEFAULT_CONFIG.schemaVersion) {
      fail("STORAGE_ERROR", "data store uses a newer schema version");
    }
    this.config = normalizeConfig({ ...(storedConfig ?? {}), ...(this.options.config ?? {}) });
    await writeEncryptedJson(this.configPath, this.keys, serializableConfig(this.config), "config");

    this.eventsPath = path.join(this.dataDir, "events.jsonl");
    this.runDir = path.join(this.dataDir, "runs");
    this.idempotencyDir = path.join(this.dataDir, "idempotency");
    this.snapshots = new SnapshotStore({
      workspace: this.workspace,
      dataDir: this.dataDir,
      keys: this.keys,
      config: this.config,
    });
    this.restoreEngine = new RestoreEngine({
      workspace: this.workspace,
      dataDir: this.dataDir,
      keys: this.keys,
      config: this.config,
      snapshots: this.snapshots,
      appendEvent: (event) => this._appendEventLocked(event),
    });

    await this._withMutexOnce(async () => {
      await this._loadAuditChainLocked();
      await this._verifyAuditLocked();
      await this.restoreEngine.recover();
      await this._abortStaleRunsLocked();
    });
    this.initialized = true;
    return this;
  }

  async _acquireMutex() {
    const lockDir = path.join(this.dataDir, "mutex");
    const ownerPath = path.join(lockDir, "owner.json");
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try {
        await fs.mkdir(lockDir, { mode: 0o700 });
        const token = crypto.randomBytes(16).toString("hex");
        const owner = {
          token,
          pid: process.pid,
          instanceId: this.instanceId,
          createdAt: new Date().toISOString(),
        };
        await atomicWriteFile(ownerPath, Buffer.from(JSON.stringify(owner)));
        this.lockToken = token;
        return;
      } catch (error) {
        if (error?.code !== "EEXIST") throw toReplayError(error);
        let stale = false;
        try {
          const stat = await fs.stat(lockDir);
          stale = Date.now() - stat.mtimeMs > this.config.mutexTtlMs;
          if (!stale) {
            try {
              const owner = JSON.parse(await fs.readFile(path.join(lockDir, "owner.json"), "utf8"));
              stale = !processIsAlive(owner.pid);
            } catch (ownerError) {
              if (ownerError.code !== "ENOENT") stale = true;
            }
          }
        } catch (statError) {
          if (statError.code === "ENOENT") continue;
          throw toReplayError(statError);
        }
        if (stale) {
          const abandoned = `${lockDir}.stale-${crypto.randomBytes(6).toString("hex")}`;
          try {
            await fs.rename(lockDir, abandoned);
            await fs.unlink(path.join(abandoned, "owner.json")).catch(() => {});
            await fs.rmdir(abandoned).catch(() => {});
          } catch (renameError) {
            if (renameError.code !== "ENOENT" && renameError.code !== "EEXIST") {
              throw toReplayError(renameError);
            }
          }
        } else {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }
    }
    fail("STORAGE_ERROR", "workspace mutex could not be acquired");
  }

  async _releaseMutex() {
    if (!this.lockToken) return;
    const lockDir = path.join(this.dataDir, "mutex");
    const ownerPath = path.join(lockDir, "owner.json");
    try {
      const owner = JSON.parse(await fs.readFile(ownerPath, "utf8"));
      if (owner.token === this.lockToken) {
        await fs.unlink(ownerPath);
        await fs.rmdir(lockDir);
      }
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY") throw toReplayError(error);
    } finally {
      this.lockToken = null;
    }
  }

  async _withMutexOnce(operation) {
    await this._acquireMutex();
    try {
      return await operation();
    } finally {
      await this._releaseMutex();
    }
  }

  async _withLock(operation) {
    const run = this.queue.then(async () => {
      await this._acquireMutex();
      try {
        return await operation();
      } finally {
        await this._releaseMutex();
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  runPath(runId) {
    if (typeof runId !== "string" || !RUN_ID.test(runId)) fail("INVALID_PATH", "runId is invalid");
    return path.join(this.runDir, `${runId}.json.enc`);
  }

  async _readRunLocked(runId) {
    if (typeof runId !== "string" || !RUN_ID.test(runId)) return null;
    return readEncryptedJson(this.runPath(runId), this.keys, `run:${runId}`);
  }

  async _writeRunLocked(run) {
    await writeEncryptedJson(this.runPath(run.runId), this.keys, run, `run:${run.runId}`);
  }

  async _listRunsLocked() {
    let names;
    try {
      names = await fs.readdir(this.runDir);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw toReplayError(error);
    }
    const runs = [];
    for (const name of names) {
      const match = /^(run_[0-9a-f]{32})\.json\.enc$/.exec(name);
      if (match) {
        const run = await this._readRunLocked(match[1]);
        if (!run || run.runId !== match[1]) fail("INTEGRITY_ERROR", "run record is invalid");
        runs.push(run);
      }
    }
    runs.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    return runs;
  }

  idempotencyPath(keyHash) {
    return path.join(this.idempotencyDir, `${keyHash}.json.enc`);
  }

  _idempotencyHash(idempotencyKey) {
    return sha256(`idempotency\0${requiredString(idempotencyKey, "idempotencyKey", 256)}`);
  }

  async _checkIdempotencyLocked(keyHash, operation, requestHash) {
    const record = await readEncryptedJson(
      this.idempotencyPath(keyHash),
      this.keys,
      `idempotency:${keyHash}`,
    );
    if (!record) return null;
    if (record.keyHash !== keyHash || record.operation !== operation || record.requestHash !== requestHash) {
      fail("IDEMPOTENCY_CONFLICT", "idempotency key was already used for a different request");
    }
    return record;
  }

  async _writeIdempotencyLocked(keyHash, operation, requestHash, result) {
    const record = {
      schemaVersion: 1,
      keyHash,
      operation,
      requestHash,
      status: "completed",
      result,
      createdAt: new Date().toISOString(),
    };
    await writeEncryptedJson(
      this.idempotencyPath(keyHash),
      this.keys,
      record,
      `idempotency:${keyHash}`,
    );
  }

  async _loadAuditChainLocked() {
    let text;
    try {
      text = await fs.readFile(this.eventsPath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        this.lastSequence = 0;
        this.headHash = GENESIS_HASH;
        this.auditLogLength = 0;
        this.auditEvents = [];
        return;
      }
      throw toReplayError(error);
    }
    if (text.length > this.config.maxTotalBytes) fail("INTEGRITY_ERROR", "audit log is too large");
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    if (lines.some((line) => line.trim() === "")) fail("INTEGRITY_ERROR", "audit log contains an empty record");
    const events = [];
    let sequence = 1;
    let previousHash = GENESIS_HASH;
    for (const line of lines) {
      let event;
      try {
        event = decryptJson(this.keys, line, "event-log");
      } catch (error) {
        if (error?.code === "INTEGRITY_ERROR") throw error;
        fail("INTEGRITY_ERROR", "audit event cannot be decrypted", error);
      }
      if (typeof event.type !== "string" || typeof event.time !== "string" || !event.data || typeof event.data !== "object") {
        fail("INTEGRITY_ERROR", "audit event payload is invalid");
      }
      verifyAuditEvent(event, this.keys, sequence, previousHash);
      events.push(event);
      previousHash = event.hash;
      sequence += 1;
    }
    this.auditEvents = events;
    this.lastSequence = events.at(-1)?.sequence ?? 0;
    this.headHash = events.at(-1)?.hash ?? GENESIS_HASH;
    this.auditLogLength = Buffer.byteLength(text, "utf8");
  }

  async _verifyAuditLocked() {
    await this._loadAuditChainLocked();
    const anchor = await this.anchorStore.load();
    if (!anchor) {
      if (this.lastSequence !== 0) fail("INTEGRITY_ERROR", "signed head anchor is missing");
      await this.anchorStore.save({
        storeId: this.storeId,
        sequence: 0,
        headHash: GENESIS_HASH,
        logLength: 0,
        anchoredAt: new Date().toISOString(),
      });
      return;
    }
    if (anchor.sequence > this.lastSequence) fail("INTEGRITY_ERROR", "audit log was truncated or rolled back");
    if (anchor.sequence === this.lastSequence) {
      if (anchor.headHash !== this.headHash) fail("INTEGRITY_ERROR", "audit head does not match the signed anchor");
      if (anchor.logLength !== this.auditLogLength) fail("INTEGRITY_ERROR", "audit log length does not match the signed anchor");
      return;
    }
    await this.anchorStore.save({
      storeId: this.storeId,
      sequence: this.lastSequence,
      headHash: this.headHash,
      logLength: this.auditLogLength,
      anchoredAt: new Date().toISOString(),
    });
  }

  async _appendEventLocked({ type, data }) {
    await this._verifyAuditLocked();
    requiredString(type, "event type", 128);
    const event = signAuditEvent({
      sequence: this.lastSequence + 1,
      type,
      time: new Date().toISOString(),
      data,
      prevHash: this.headHash,
    }, this.keys);
    const line = Buffer.concat([encryptJson(this.keys, event, "event-log"), Buffer.from("\n")]);
    const existed = await fs.access(this.eventsPath).then(() => true, () => false);
    const handle = await fs.open(this.eventsPath, "a", 0o600);
    try {
      await handle.writeFile(line);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!existed) {
      await fsyncDirectory(this.dataDir);
    }
    this.lastSequence = event.sequence;
    this.headHash = event.hash;
    this.auditLogLength += line.length;
    this.auditEvents.push(event);
    await this.anchorStore.save({
      storeId: this.storeId,
      sequence: event.sequence,
      headHash: event.hash,
      logLength: this.auditLogLength,
      anchoredAt: new Date().toISOString(),
    });
    return event;
  }

  async _abortRunLocked(run, reason) {
    const event = await this._appendEventLocked({
      type: "run_aborted",
      data: { runId: run.runId, sessionId: run.sessionId, reason },
    });
    run.status = "aborted";
    run.sequence = event.sequence;
    run.updatedAt = new Date().toISOString();
    run.abortReason = reason;
    await this._writeRunLocked(run);
  }

  async _abortStaleRunsLocked() {
    const runs = await this._listRunsLocked();
    for (const run of runs) {
      if (run.status !== "recording" && run.status !== "preparing") continue;
      const expired = Date.parse(run.expiresAt) <= Date.now();
      const ownerGone = run.ownerPid === process.pid
        ? run.ownerInstance !== this.instanceId
        : !processIsAlive(run.ownerPid);
      if (expired || ownerGone) await this._abortRunLocked(run, expired ? "ttl_expired" : "orphaned");
    }
  }

  async begin(input = {}) {
    try {
      await this.init();
      const sessionId = requiredString(input.sessionId, "sessionId", 512);
      const keyHash = this._idempotencyHash(input.idempotencyKey);
      const requestHash = sha256(canonicalJson({ operation: "begin", sessionId }));
      return await this._withLock(async () => {
        await this._verifyAuditLocked();
        const existing = await this._checkIdempotencyLocked(keyHash, "begin", requestHash);
        if (existing) return existing.result;
        const snapshot = await this.snapshots.createSnapshot();
        const runId = newId("run");
        const event = await this._appendEventLocked({
          type: "run_begun",
          data: { runId, sessionId, snapshotId: snapshot.id },
        });
        const now = new Date().toISOString();
        const run = {
          schemaVersion: 1,
          runId,
          sessionId,
          status: "recording",
          beforeSnapshotId: snapshot.id,
          afterSnapshotId: null,
          sequence: event.sequence,
          createdAt: now,
          updatedAt: now,
          expiresAt: new Date(Date.now() + this.config.runTtlMs).toISOString(),
          ownerPid: process.pid,
          ownerInstance: this.instanceId,
          beginKeyHash: keyHash,
          checkpointKeyHash: null,
          result: null,
        };
        await this._writeRunLocked(run);
        const result = { runId, snapshotId: snapshot.id, sequence: event.sequence, status: "recording" };
        await this._writeIdempotencyLocked(keyHash, "begin", requestHash, result);
        return result;
      });
    } catch (error) {
      throw toReplayError(error);
    }
  }

  async checkpoint(input = {}) {
    try {
      await this.init();
      const runId = requiredString(input.runId, "runId", 128);
      const keyHash = this._idempotencyHash(input.idempotencyKey);
      const requestHash = sha256(canonicalJson({ operation: "checkpoint", runId }));
      return await this._withLock(async () => {
        await this._verifyAuditLocked();
        const existing = await this._checkIdempotencyLocked(keyHash, "checkpoint", requestHash);
        if (existing) return existing.result;
        const run = await this._readRunLocked(runId);
        if (!run) fail("RUN_NOT_FOUND", "run not found");
        if (run.status === "checkpointed" && run.checkpointKeyHash === keyHash && run.result) {
          return run.result;
        }
        if (run.status !== "recording") fail("RUN_CLOSED", "run is not recording");
        if (Date.parse(run.expiresAt) <= Date.now()) {
          await this._abortRunLocked(run, "ttl_expired");
          fail("RUN_CLOSED", "run expired");
        }
        const before = await this.snapshots.loadSnapshot(run.beforeSnapshotId);
        const after = await this.snapshots.createSnapshot({ parentId: before.id });
        const changes = compareSnapshots(before, after);
        const event = await this._appendEventLocked({
          type: "run_checkpointed",
          data: { runId, snapshotId: after.id, changes },
        });
        const result = {
          runId,
          snapshotId: after.id,
          sequence: event.sequence,
          status: "checkpointed",
          changes,
        };
        run.status = "checkpointed";
        run.afterSnapshotId = after.id;
        run.sequence = event.sequence;
        run.checkpointKeyHash = keyHash;
        run.changes = changes;
        run.result = result;
        run.updatedAt = new Date().toISOString();
        await this._writeRunLocked(run);
        await this._writeIdempotencyLocked(keyHash, "checkpoint", requestHash, result);
        return result;
      });
    } catch (error) {
      throw toReplayError(error);
    }
  }

  async status() {
    try {
      await this.init();
      return await this._withLock(async () => {
        await this._verifyAuditLocked();
        await this._abortStaleRunsLocked();
        const runs = await this._listRunsLocked();
        return {
          workspace: this.workspace,
          lastSequence: this.lastSequence,
          integrity: "ok",
          runs: runs.map((run) => ({
            runId: run.runId,
            sessionId: run.sessionId,
            status: run.status,
            beforeSnapshotId: run.beforeSnapshotId,
            afterSnapshotId: run.afterSnapshotId,
            sequence: run.sequence,
            createdAt: run.createdAt,
            updatedAt: run.updatedAt,
            expiresAt: run.expiresAt,
            changes: run.changes ?? [],
            summary: run.summary ?? "",
          })),
        };
      });
    } catch (error) {
      throw toReplayError(error);
    }
  }

  async diff(input = {}) {
    try {
      await this.init();
      const snapshotId = validateSnapshotId(input.snapshotId);
      return await this._withLock(async () => {
        await this._verifyAuditLocked();
        return buildDiff({
          snapshots: this.snapshots,
          workspace: this.workspace,
          snapshotId,
          path: input.path,
          config: this.config,
        });
      });
    } catch (error) {
      throw toReplayError(error);
    }
  }

  async restore(input = {}) {
    try {
      await this.init();
      const snapshotId = validateSnapshotId(input.snapshotId);
      if (!Object.hasOwn(input, "expectedCurrentHash")) {
        fail("INVALID_PATH", "expectedCurrentHash is required");
      }
      const expectedCurrentHash = validateExpectedHash(input.expectedCurrentHash);
      const keyHash = this._idempotencyHash(input.idempotencyKey);
      const requestHash = sha256(canonicalJson({
        operation: "restore",
        snapshotId,
        path: input.path,
        expectedCurrentHash,
      }));
      return await this._withLock(async () => {
        await this._verifyAuditLocked();
        const existing = await this._checkIdempotencyLocked(keyHash, "restore", requestHash);
        if (existing) return existing.result;
        const journal = await this.restoreEngine.findByKeyHash(keyHash);
        if (journal) {
          if (journal.requestHash !== requestHash) fail("IDEMPOTENCY_CONFLICT", "idempotency key maps to another restore");
          await this._writeIdempotencyLocked(keyHash, "restore", requestHash, journal.result);
          return journal.result;
        }
        const result = await this.restoreEngine.restore({
          snapshotId,
          path: input.path,
          expectedCurrentHash,
          keyHash,
          requestHash,
        });
        await this._writeIdempotencyLocked(keyHash, "restore", requestHash, result);
        return result;
      });
    } catch (error) {
      throw toReplayError(error);
    }
  }
}

export function createReplayStore(options) {
  return new ReplayStore(options);
}

export { DEFAULT_CONFIG };
