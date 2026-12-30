import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export const SCHEMA_VERSION = 1;
export const STABLE_ERROR_CODES = new Set([
  "INVALID_PATH",
  "UNSUPPORTED_PATH",
  "SENSITIVE_FILE",
  "NOT_FOUND",
  "CONFLICT",
  "INTEGRITY_ERROR",
  "ENCRYPTION_UNAVAILABLE",
  "IDEMPOTENCY_CONFLICT",
  "RUN_NOT_FOUND",
  "RUN_CLOSED",
  "STORAGE_ERROR",
]);

export const DEFAULT_EXCLUDES = Object.freeze([
  ".git",
  "node_modules",
  ".agent-replay",
  ".stepcode",
  ".playwright-mcp",
  "dist",
  "coverage",
  "release",
]);

export const DEFAULT_SENSITIVE_PATTERNS = Object.freeze([
  /(^|\/)\.env(?:\..*)?$/i,
  /(^|\/)\.ssh(?:\/|$)/i,
  /(^|\/)\.aws(?:\/|$)/i,
  /(^|\/)\.gnupg(?:\/|$)/i,
  /(^|\/)(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)(?:\..*)?$/i,
  /(^|\/)(?:credentials?|secrets?)(?:[._-].*)?$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx)$/i,
]);

export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: SCHEMA_VERSION,
  retentionDays: 7,
  maxCheckpoints: 50,
  maxFileBytes: 10 * 1024 * 1024,
  maxFiles: 5000,
  maxTotalBytes: 100 * 1024 * 1024,
  maxResponseBytes: 2 * 1024 * 1024,
  runTtlMs: 24 * 60 * 60 * 1000,
  mutexTtlMs: 5 * 60 * 1000,
  excludes: DEFAULT_EXCLUDES,
  sensitivePatterns: DEFAULT_SENSITIVE_PATTERNS,
});

export class ReplayError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "ReplayError";
    this.code = code;
  }
}

export function fail(code, message, cause) {
  throw new ReplayError(code, message, cause ? { cause } : undefined);
}

export function toReplayError(error, fallbackCode = "STORAGE_ERROR") {
  if (error instanceof ReplayError) return error;
  if (error && STABLE_ERROR_CODES.has(error.code)) {
    return new ReplayError(error.code, error.message, { cause: error });
  }
  return new ReplayError(fallbackCode, error?.message || "Storage operation failed", {
    cause: error,
  });
}

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

function comparablePath(value) {
  return process.platform === "win32" ? value.toLowerCase() : value;
}

export function isInside(parent, child) {
  const relative = path.relative(comparablePath(parent), comparablePath(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function pathsOverlap(first, second) {
  return isInside(first, second) || isInside(second, first);
}

async function realpathOrAncestor(input) {
  const absolute = path.resolve(input);
  const suffix = [];
  let current = absolute;
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...suffix);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      suffix.unshift(path.basename(current));
      current = parent;
    }
  }
}

async function hasSymlinkComponent(input) {
  const absolute = path.resolve(input);
  const root = path.parse(absolute).root;
  let current = root;
  const segments = absolute.slice(root.length).split(path.sep).filter(Boolean);
  for (const segment of segments) {
    current = path.join(current, segment);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }
  return false;
}

export async function resolveWorkspace(workspace) {
  if (typeof workspace !== "string" || workspace.trim() === "") {
    fail("INVALID_PATH", "workspace must be a non-empty path");
  }
  let real;
  try {
    real = await fs.realpath(path.resolve(workspace));
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) fail("INVALID_PATH", "workspace must be a directory");
  } catch (error) {
    if (error instanceof ReplayError) throw error;
    fail("INVALID_PATH", "workspace does not exist or cannot be resolved", error);
  }
  return real;
}

function workspaceHash(workspace) {
  return sha256(comparablePath(workspace));
}

export async function resolveDataDir({ workspace, dataDir, anchorDir } = {}) {
  const realWorkspace = await resolveWorkspace(workspace);
  const hash = workspaceHash(realWorkspace);
  const fallback = path.join(os.tmpdir(), "agent-replay", hash);
  const requested = dataDir
    ? path.resolve(dataDir)
    : path.join(os.homedir(), ".agent-replay", hash);

  let resolved;
  let usedFallback = false;
  try {
    resolved = await realpathOrAncestor(requested);
    if (pathsOverlap(realWorkspace, resolved)) {
      if (dataDir) fail("INVALID_PATH", "data directory must be outside the workspace");
      resolved = await realpathOrAncestor(fallback);
      usedFallback = true;
    }
  } catch (error) {
    if (error instanceof ReplayError) throw error;
    if (dataDir) fail("INVALID_PATH", "data directory cannot be resolved", error);
    resolved = await realpathOrAncestor(fallback);
    usedFallback = true;
  }

  if (await hasSymlinkComponent(requested)) {
    fail("UNSUPPORTED_PATH", "data directory must not traverse a symbolic link or junction");
  }

  if (pathsOverlap(realWorkspace, resolved)) {
    fail("INVALID_PATH", "unable to select a data directory outside the workspace");
  }

  const requestedAnchor = anchorDir
    ? path.resolve(anchorDir)
    : path.join(os.homedir(), ".agent-replay", "anchors");
  let resolvedAnchor;
  try {
    resolvedAnchor = await realpathOrAncestor(requestedAnchor);
    if (pathsOverlap(realWorkspace, resolvedAnchor) || pathsOverlap(resolved, resolvedAnchor)) {
      resolvedAnchor = await realpathOrAncestor(path.join(os.tmpdir(), "agent-replay-anchors", hash));
    }
  } catch {
    resolvedAnchor = await realpathOrAncestor(path.join(os.tmpdir(), "agent-replay-anchors", hash));
  }
  if (pathsOverlap(realWorkspace, resolvedAnchor) || pathsOverlap(resolved, resolvedAnchor)) {
    fail("INVALID_PATH", "unable to select an anchor directory outside workspace and data storage");
  }

  const storeId = sha256(`${comparablePath(realWorkspace)}\0${comparablePath(resolved)}`);
  return {
    workspace: realWorkspace,
    dataDir: resolved,
    anchorDir: resolvedAnchor,
    storeId,
    workspaceHash: hash,
    usedFallback,
  };
}

export function normalizeRelativePath(input) {
  if (typeof input !== "string" || input.length === 0 || input.includes("\0")) {
    fail("INVALID_PATH", "path must be a non-empty string");
  }
  if (/^[a-z]:/i.test(input)) {
    fail("INVALID_PATH", "absolute paths are not supported");
  }
  if (/^\\\\/.test(input) || /^\\\//.test(input)) {
    fail("UNSUPPORTED_PATH", "UNC and device paths are not supported");
  }
  if (input.includes(":") || input.includes("//")) {
    fail("UNSUPPORTED_PATH", "alternate data streams and unsupported path syntax are not supported");
  }
  const segments = input.replaceAll("\\", "/").split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    fail("INVALID_PATH", "path traversal and empty segments are not allowed");
  }
  if (process.platform === "win32") {
    const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
    if (segments.some((segment) => reserved.test(segment) || /[. ]$/.test(segment))) {
      fail("UNSUPPORTED_PATH", "unsupported Windows path component");
    }
  }
  return segments.join("/");
}

export async function assertSafeWorkspacePath(workspace, relativePath, options = {}) {
  const normalized = normalizeRelativePath(relativePath);
  const absolute = path.resolve(workspace, ...normalized.split("/"));
  if (!isInside(workspace, absolute) || absolute === workspace) {
    fail("INVALID_PATH", "path escapes the workspace");
  }

  const realWorkspace = await fs.realpath(workspace);
  let current = realWorkspace;
  const segments = normalized.split("/");
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (error.code === "ENOENT") {
        if (options.allowMissing || index < segments.length - 1) break;
        fail("NOT_FOUND", "file not found", error);
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      fail("UNSUPPORTED_PATH", "symbolic links and junctions are not supported");
    }
    if (index < segments.length - 1 && !stat.isDirectory()) {
      fail("UNSUPPORTED_PATH", "path parent is not a directory");
    }
    if (index === segments.length - 1) {
      if (!stat.isFile()) fail("UNSUPPORTED_PATH", "path is not a regular file");
      if (stat.nlink > 1) fail("UNSUPPORTED_PATH", "hard-linked files are not supported");
    }
  }

  try {
    const ancestor = await realpathOrAncestor(path.dirname(absolute));
    if (!isInside(realWorkspace, ancestor)) {
      fail("UNSUPPORTED_PATH", "resolved path escapes the workspace");
    }
  } catch (error) {
    if (error instanceof ReplayError) throw error;
    fail("UNSUPPORTED_PATH", "path could not be resolved safely", error);
  }
  return { normalized, absolute };
}

export async function inspectWorkspaceFile(workspace, relativePath) {
  const safe = await assertSafeWorkspacePath(workspace, relativePath);
  const stat = await fs.lstat(safe.absolute);
  return { ...safe, stat };
}

export function isSensitivePath(relativePath, patterns = DEFAULT_SENSITIVE_PATTERNS) {
  const normalized = relativePath.replaceAll("\\", "/").toLowerCase();
  return patterns.some((pattern) => pattern.test(normalized));
}

export function containsSensitiveContent(value) {
  const text = Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
  const patterns = [
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bASIA[0-9A-Z]{16}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    /\bAIza[0-9A-Za-z_-]{35}\b/,
    /\bsk-[A-Za-z0-9_-]{16,}\b/,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
    /(?:password|passwd|api[_-]?(?:key|token)|access[_-]?token|auth[_-]?token|client[_-]?secret|secret)\s*[:=]\s*["']?[A-Za-z0-9/+=_.-]{8,}/i,
  ];
  return patterns.some((pattern) => pattern.test(text));
}

function positiveInteger(value, name, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail("STORAGE_ERROR", `${name} must be a positive integer`);
  }
  return value;
}

export function normalizeConfig(input = {}) {
  const excludes = input.excludes === undefined ? DEFAULT_EXCLUDES : input.excludes;
  const sensitivePatterns = input.sensitivePatterns === undefined
    ? DEFAULT_SENSITIVE_PATTERNS
    : input.sensitivePatterns;
  if (!Array.isArray(excludes) || excludes.some((entry) => typeof entry !== "string")) {
    fail("STORAGE_ERROR", "excludes must be an array of strings");
  }
  if (!Array.isArray(sensitivePatterns) || sensitivePatterns.some((entry) => !(entry instanceof RegExp))) {
    fail("STORAGE_ERROR", "sensitivePatterns must be an array of regular expressions");
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    retentionDays: positiveInteger(input.retentionDays, "retentionDays", DEFAULT_CONFIG.retentionDays),
    maxCheckpoints: positiveInteger(input.maxCheckpoints, "maxCheckpoints", DEFAULT_CONFIG.maxCheckpoints),
    maxFileBytes: positiveInteger(input.maxFileBytes, "maxFileBytes", DEFAULT_CONFIG.maxFileBytes),
    maxFiles: positiveInteger(input.maxFiles, "maxFiles", DEFAULT_CONFIG.maxFiles),
    maxTotalBytes: positiveInteger(input.maxTotalBytes, "maxTotalBytes", DEFAULT_CONFIG.maxTotalBytes),
    maxResponseBytes: positiveInteger(input.maxResponseBytes, "maxResponseBytes", DEFAULT_CONFIG.maxResponseBytes),
    runTtlMs: positiveInteger(input.runTtlMs, "runTtlMs", DEFAULT_CONFIG.runTtlMs),
    mutexTtlMs: positiveInteger(input.mutexTtlMs, "mutexTtlMs", DEFAULT_CONFIG.mutexTtlMs),
    excludes: [...new Set([...DEFAULT_EXCLUDES, ...excludes])],
    sensitivePatterns: [...DEFAULT_SENSITIVE_PATTERNS, ...sensitivePatterns],
  };
}
