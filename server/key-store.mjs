import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fail } from "./config.mjs";
import {
  atomicWriteFile,
  decryptBuffer,
  encryptBuffer,
  fsyncDirectory,
  signAnchor,
  verifyAnchor,
} from "./crypto.mjs";

function parseKey(value) {
  if (Buffer.isBuffer(value)) {
    if (value.length === 32) return Buffer.from(value);
    fail("ENCRYPTION_UNAVAILABLE", "encryption key must be exactly 32 bytes");
  }
  if (typeof value !== "string" || value.trim() === "") {
    fail("ENCRYPTION_UNAVAILABLE", "encryption key override is invalid");
  }
  const trimmed = value.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.length === 32 && decoded.toString("base64") === trimmed) return decoded;
  fail("ENCRYPTION_UNAVAILABLE", "encryption key override must be 32 bytes encoded as hex or base64");
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn("powershell.exe", [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      encoded,
    ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    let settled = false;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    child.stdout.on("data", (chunk) => {
      stdout.push(chunk);
      if (stdout.reduce((total, item) => total + item.length, 0) > 1024 * 1024) {
        child.kill();
        finish(new Error("DPAPI output too large"));
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr.push(chunk);
      if (stderr.reduce((total, item) => total + item.length, 0) > 64 * 1024) child.kill();
    });
    child.on("error", () => finish(new Error("PowerShell is unavailable")));
    child.on("close", (code) => {
      if (code === 0) finish(null, Buffer.concat(stdout).toString("utf8").trim());
      else finish(new Error("DPAPI operation failed"));
    });
    timer = setTimeout(() => {
      child.kill();
      finish(new Error("DPAPI operation timed out"));
    }, 15_000);
    timer.unref?.();
  });
}

function dpapiScript(bytes, protect) {
  const operation = protect ? "Protect" : "Unprotect";
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    `$inputBytes = [Convert]::FromBase64String('${bytes.toString("base64")}')`,
    `$outputBytes = [System.Security.Cryptography.ProtectedData]::${operation}($inputBytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    "[Console]::Out.Write([Convert]::ToBase64String($outputBytes))",
  ].join("; ");
}

export async function protectDpapi(bytes) {
  if (process.platform !== "win32") fail("ENCRYPTION_UNAVAILABLE", "DPAPI is only available on Windows");
  try {
    const output = await runPowerShell(dpapiScript(bytes, true));
    const protectedBytes = Buffer.from(output, "base64");
    if (protectedBytes.length === 0 || protectedBytes.toString("base64") !== output) {
      fail("ENCRYPTION_UNAVAILABLE", "DPAPI returned invalid protected data");
    }
    return protectedBytes;
  } catch (error) {
    if (error?.code === "ENCRYPTION_UNAVAILABLE") throw error;
    fail("ENCRYPTION_UNAVAILABLE", "DPAPI protection is unavailable", error);
  }
}

export async function unprotectDpapi(bytes) {
  if (process.platform !== "win32") fail("ENCRYPTION_UNAVAILABLE", "DPAPI is only available on Windows");
  try {
    const output = await runPowerShell(dpapiScript(bytes, false));
    const plaintext = Buffer.from(output, "base64");
    if (plaintext.length === 0 || plaintext.toString("base64") !== output) {
      fail("ENCRYPTION_UNAVAILABLE", "DPAPI returned invalid plaintext");
    }
    return plaintext;
  } catch (error) {
    if (error?.code === "ENCRYPTION_UNAVAILABLE") throw error;
    fail("ENCRYPTION_UNAVAILABLE", "DPAPI unprotection is unavailable", error);
  }
}

export async function loadOrCreateKey({ dataDir, key, env = process.env } = {}) {
  const override = key !== undefined ? key : env.AGENT_REPLAY_KEY;
  if (override !== undefined) {
    return { key: parseKey(override), source: override === key ? "option" : "env", keyPath: null };
  }
  if (process.platform !== "win32") {
    fail("ENCRYPTION_UNAVAILABLE", "AGENT_REPLAY_KEY is required when DPAPI is unavailable");
  }
  const keyPath = path.join(dataDir, "key.dpapi");
  let protectedBytes;
  try {
    protectedBytes = await fs.readFile(keyPath);
  } catch (error) {
    if (error.code !== "ENOENT") fail("ENCRYPTION_UNAVAILABLE", "encryption key cannot be read", error);
  }
  if (protectedBytes) {
    const keyBytes = await unprotectDpapi(protectedBytes);
    if (keyBytes.length !== 32) fail("ENCRYPTION_UNAVAILABLE", "stored encryption key is invalid");
    return { key: keyBytes, source: "dpapi", keyPath };
  }
  const keyBytes = crypto.randomBytes(32);
  protectedBytes = await protectDpapi(keyBytes);
  let handle;
  try {
    handle = await fs.open(keyPath, "wx", 0o600);
    await handle.writeFile(protectedBytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fsyncDirectory(dataDir);
    return { key: keyBytes, source: "dpapi", keyPath };
  } catch (error) {
    await handle?.close().catch(() => {});
    if (error.code !== "EEXIST") fail("ENCRYPTION_UNAVAILABLE", "encryption key cannot be created", error);
    const existing = await fs.readFile(keyPath);
    const existingKey = await unprotectDpapi(existing);
    if (existingKey.length !== 32) fail("ENCRYPTION_UNAVAILABLE", "stored encryption key is invalid");
    return { key: existingKey, source: "dpapi", keyPath };
  }
}

export class AnchorStore {
  constructor({ anchorDir, storeId, keys, useDpapi }) {
    this.anchorDir = anchorDir;
    this.storeId = storeId;
    this.keys = keys;
    this.useDpapi = useDpapi;
    this.filename = path.join(anchorDir, `${storeId}.anchor`);
    this.context = `anchor:${storeId}`;
  }

  async load() {
    let stored;
    try {
      stored = await fs.readFile(this.filename);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      fail("INTEGRITY_ERROR", "head anchor cannot be read", error);
    }
    let parsed;
    try {
      const plaintext = this.useDpapi ? await unprotectDpapi(stored) : decryptBuffer(this.keys, stored, this.context);
      parsed = JSON.parse(plaintext.toString("utf8"));
    } catch (error) {
      if (error?.code === "INTEGRITY_ERROR" || error?.code === "ENCRYPTION_UNAVAILABLE") throw error;
      fail("INTEGRITY_ERROR", "head anchor cannot be decoded", error);
    }
    const anchor = verifyAnchor(this.keys, parsed);
    if (anchor.storeId !== this.storeId) fail("INTEGRITY_ERROR", "head anchor belongs to another store");
    return anchor;
  }

  async save(anchor) {
    const signed = signAnchor(this.keys, anchor);
    const plaintext = Buffer.from(JSON.stringify(signed), "utf8");
    if (this.useDpapi) {
      await atomicWriteFile(this.filename, await protectDpapi(plaintext));
    } else {
      await atomicWriteFile(this.filename, encryptBuffer(this.keys, plaintext, this.context));
    }
    return signed;
  }
}
