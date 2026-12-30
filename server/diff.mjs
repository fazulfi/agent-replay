import fs from "node:fs/promises";
import { TextDecoder } from "node:util";
import { createPatch } from "diff";
import {
  containsSensitiveContent,
  fail,
  inspectWorkspaceFile,
  isSensitivePath,
  normalizeRelativePath,
  sha256,
} from "./config.mjs";
import { hashFile } from "./crypto.mjs";

const utf8 = new TextDecoder("utf-8", { fatal: true });

function asText(buffer, filePath) {
  if (buffer.includes(0)) fail("UNSUPPORTED_PATH", `binary diff is not supported for ${filePath}`);
  try {
    return utf8.decode(buffer);
  } catch (error) {
    fail("UNSUPPORTED_PATH", `file is not valid UTF-8: ${filePath}`, error);
  }
}

async function currentFile(workspace, normalized, config) {
  if (isSensitivePath(normalized, config.sensitivePatterns)) {
    fail("SENSITIVE_FILE", "sensitive files are not restorable");
  }
  let inspected;
  try {
    inspected = await inspectWorkspaceFile(workspace, normalized);
  } catch (error) {
    if (error?.code === "NOT_FOUND") return { hash: null, buffer: null };
    throw error;
  }
  let buffer;
  try {
    buffer = await fs.readFile(inspected.absolute);
  } catch (error) {
    if (error.code === "ENOENT") return { hash: null, buffer: null };
    throw error;
  }
  if (containsSensitiveContent(buffer)) {
    return { hash: null, buffer: null, sensitiveContent: true };
  }
  return { hash: await hashFile(inspected.absolute), buffer };
}

export async function buildDiff({ snapshots, workspace, snapshotId, path: filePath, config }) {
  const normalized = normalizeRelativePath(filePath);
  if (isSensitivePath(normalized, config.sensitivePatterns)) {
    fail("SENSITIVE_FILE", "sensitive files are not restorable");
  }
  const afterSnapshot = await snapshots.loadSnapshot(snapshotId);
  const beforeSnapshot = afterSnapshot.parentId
    ? await snapshots.loadSnapshot(afterSnapshot.parentId)
    : null;

  const beforeEntry = beforeSnapshot?.files.find((file) => file.path === normalized) ?? null;
  const afterEntry = afterSnapshot.files.find((file) => file.path === normalized) ?? null;
  const current = await currentFile(workspace, normalized, config);
  if (current.sensitiveContent) {
    return {
      path: normalized,
      before: "",
      after: "",
      unified: "",
      restorable: false,
      currentHash: null,
      expectedCurrentHash: afterEntry?.hash ?? null,
    };
  }
  if (!beforeEntry && !afterEntry && !current.buffer) fail("NOT_FOUND", "file was not found in the snapshot or workspace");

  const beforeBuffer = beforeEntry ? (await snapshots.readSnapshotFile(beforeSnapshot, normalized)).buffer : null;
  const afterBuffer = afterEntry ? (await snapshots.readSnapshotFile(afterSnapshot, normalized)).buffer : null;
  const before = beforeBuffer ? asText(beforeBuffer, normalized) : null;
  const after = afterBuffer ? asText(afterBuffer, normalized) : null;
  const unified = before === null && after === null
    ? ""
    : createPatch(normalized, before ?? "", after ?? "", undefined, undefined, { context: 3 });

  if (Buffer.byteLength(unified, "utf8") > config.maxResponseBytes
      || Buffer.byteLength(before ?? "", "utf8") > config.maxResponseBytes
      || Buffer.byteLength(after ?? "", "utf8") > config.maxResponseBytes) {
    fail("STORAGE_ERROR", "diff exceeds the configured response size limit");
  }
  if (current.buffer && current.hash !== sha256(current.buffer)) {
    fail("INTEGRITY_ERROR", "workspace file changed while the diff was being generated");
  }

  return {
    path: normalized,
    before,
    after,
    unified,
    restorable: Boolean(beforeEntry),
    currentHash: current.hash,
    expectedCurrentHash: afterEntry?.hash ?? null,
  };
}
