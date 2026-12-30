import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { canonicalJson, fail, sha256, toReplayError } from "./config.mjs";

const ENVELOPE_VERSION = 1;
const AES_ALGORITHM = "aes-256-gcm";

export function deriveKeys(masterKey) {
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== 32) {
    fail("ENCRYPTION_UNAVAILABLE", "encryption key must be exactly 32 bytes");
  }
  const derive = (info) => Buffer.from(crypto.hkdfSync(
    "sha256",
    masterKey,
    Buffer.from("agent-replay:v1", "utf8"),
    Buffer.from(info, "utf8"),
    32,
  ));
  return {
    encryption: derive("record-encryption"),
    auditMac: derive("audit-mac"),
    anchor: derive("head-anchor"),
  };
}

function encode(value) {
  return Buffer.isBuffer(value) ? value.toString("base64") : Buffer.from(value).toString("base64");
}

function decode(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    fail("INTEGRITY_ERROR", `encrypted record is missing ${name}`);
  }
  const buffer = Buffer.from(value, "base64");
  if (buffer.length === 0 || buffer.toString("base64") !== value) {
    fail("INTEGRITY_ERROR", `encrypted record has invalid ${name}`);
  }
  return buffer;
}

export function encryptBuffer(keys, plaintext, context) {
  if (!Buffer.isBuffer(plaintext)) plaintext = Buffer.from(plaintext);
  if (typeof context !== "string" || context.length === 0) {
    fail("STORAGE_ERROR", "encryption context is required");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, keys.encryption, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.from(JSON.stringify({
    v: ENVELOPE_VERSION,
    alg: AES_ALGORITHM,
    iv: encode(iv),
    tag: encode(cipher.getAuthTag()),
    data: encode(ciphertext),
  }));
}

export function decryptBuffer(keys, envelope, context) {
  let parsed;
  try {
    parsed = JSON.parse(Buffer.isBuffer(envelope) ? envelope.toString("utf8") : envelope);
  } catch (error) {
    fail("INTEGRITY_ERROR", "encrypted record is not valid JSON", error);
  }
  if (!parsed || parsed.v !== ENVELOPE_VERSION || parsed.alg !== AES_ALGORITHM) {
    fail("INTEGRITY_ERROR", "unsupported encrypted record");
  }
  try {
    const decipher = crypto.createDecipheriv(AES_ALGORITHM, keys.encryption, decode(parsed.iv, "iv"));
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(decode(parsed.tag, "authentication tag"));
    return Buffer.concat([decipher.update(decode(parsed.data, "ciphertext")), decipher.final()]);
  } catch (error) {
    if (error?.code === "INTEGRITY_ERROR") throw error;
    fail("INTEGRITY_ERROR", "encrypted record authentication failed", error);
  }
}

export function encryptJson(keys, value, context) {
  return encryptBuffer(keys, Buffer.from(canonicalJson(value), "utf8"), context);
}

export function decryptJson(keys, envelope, context) {
  const plaintext = decryptBuffer(keys, envelope, context);
  try {
    return JSON.parse(plaintext.toString("utf8"));
  } catch (error) {
    fail("INTEGRITY_ERROR", "decrypted record is not valid JSON", error);
  }
}

export function hmacSha256(key, value) {
  return crypto.createHmac("sha256", key).update(value).digest("hex");
}

export function secureEqual(first, second) {
  if (typeof first !== "string" || typeof second !== "string") return false;
  const left = Buffer.from(first);
  const right = Buffer.from(second);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function auditEventHash(event) {
  const unsigned = {
    sequence: event.sequence,
    type: event.type,
    time: event.time,
    data: event.data,
    prevHash: event.prevHash,
  };
  return sha256(canonicalJson(unsigned));
}

export function signAuditEvent(event, keys) {
  const hash = auditEventHash(event);
  return { ...event, hash, mac: hmacSha256(keys.auditMac, hash) };
}

export function verifyAuditEvent(event, keys, expectedSequence, expectedPrevHash) {
  if (!event || event.sequence !== expectedSequence || event.prevHash !== expectedPrevHash) {
    fail("INTEGRITY_ERROR", "audit sequence or previous hash is invalid");
  }
  if (auditEventHash(event) !== event.hash || !secureEqual(event.mac, hmacSha256(keys.auditMac, event.hash))) {
    fail("INTEGRITY_ERROR", "audit event hash or MAC is invalid");
  }
  return event;
}

export function signAnchor(keys, anchor) {
  const payload = {
    storeId: anchor.storeId,
    sequence: anchor.sequence,
    headHash: anchor.headHash,
    logLength: anchor.logLength,
    anchoredAt: anchor.anchoredAt,
  };
  return { ...payload, signature: hmacSha256(keys.anchor, canonicalJson(payload)) };
}

export function verifyAnchor(keys, anchor) {
  if (!anchor || typeof anchor.storeId !== "string" || !Number.isSafeInteger(anchor.sequence)
      || anchor.sequence < 0 || !/^[0-9a-f]{64}$/.test(anchor.headHash)
      || !Number.isSafeInteger(anchor.logLength) || anchor.logLength < 0
      || typeof anchor.headHash !== "string" || typeof anchor.anchoredAt !== "string") {
    fail("INTEGRITY_ERROR", "head anchor is invalid");
  }
  const payload = {
    storeId: anchor.storeId,
    sequence: anchor.sequence,
    headHash: anchor.headHash,
    logLength: anchor.logLength,
    anchoredAt: anchor.anchoredAt,
  };
  if (!secureEqual(anchor.signature, hmacSha256(keys.anchor, canonicalJson(payload)))) {
    fail("INTEGRITY_ERROR", "head anchor signature is invalid");
  }
  return anchor;
}

export async function fsyncDirectory(directory) {
  let handle;
  try {
    handle = await fs.open(directory, "r");
    await handle.sync();
  } catch (error) {
    // Windows does not expose a syncable directory handle; file fsync still precedes rename.
    if (process.platform !== "win32" || !["EINVAL", "EISDIR", "EPERM", "EACCES"].includes(error.code)) {
      throw error;
    }
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function atomicWriteFile(filename, data, options = {}) {
  const directory = path.dirname(filename);
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${path.basename(filename)}.tmp-${crypto.randomBytes(8).toString("hex")}`);
  let handle;
  try {
    handle = await fs.open(temporary, "wx", options.mode ?? 0o600);
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(temporary, filename);
    await fsyncDirectory(directory);
  } catch (error) {
    await handle?.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
    throw toReplayError(error);
  }
}

export async function writeEncryptedFile(filename, keys, plaintext, context) {
  await atomicWriteFile(filename, encryptBuffer(keys, plaintext, context));
}

export async function writeEncryptedJson(filename, keys, value, context) {
  await atomicWriteFile(filename, encryptJson(keys, value, context));
}

export async function readEncryptedJson(filename, keys, context) {
  let bytes;
  try {
    bytes = await fs.readFile(filename);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw toReplayError(error);
  }
  return decryptJson(keys, bytes, context);
}

export async function hashFile(filename) {
  const hash = crypto.createHash("sha256");
  const handle = await fs.open(filename, "r");
  try {
    const buffer = Buffer.alloc(64 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(16).toString("hex")}`;
}
