import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";

const CODE_TTL_MS = 2 * 60 * 1000;
const ABSOLUTE_SESSION_MS = 8 * 60 * 60 * 1000;
const SESSION_COOKIE = "agent_replay_session";
const CSRF_COOKIE = "agent_replay_csrf";
const MAX_BODY_BYTES = 16 * 1024;
const SESSION_ATTEMPT_LIMIT = 10;
const SESSION_ATTEMPT_WINDOW_MS = 60 * 1000;
const MAX_TIMER_MS = 2_147_483_647;

const CSP = [
  "default-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "manifest-src 'none'",
  "worker-src 'none'",
].join("; ");

const ERROR_MESSAGES = {
  INVALID_PATH: "The requested path is invalid.",
  UNSUPPORTED_PATH: "This path type is not supported.",
  SENSITIVE_FILE: "This file is sensitive and cannot be viewed or restored.",
  NOT_FOUND: "The requested checkpoint or file was not found.",
  CONFLICT: "The file changed after this diff was loaded. Create a new checkpoint and review it again.",
  INTEGRITY_ERROR: "Stored replay data failed its integrity check.",
  ENCRYPTION_UNAVAILABLE: "Secure local storage is unavailable.",
  IDEMPOTENCY_CONFLICT: "This restore key was already used for a different request.",
  PARTIAL_FAILURE: "The restore finished in a partial state and needs manual review.",
  PARTIAL: "The restore finished in a partial state and needs manual review.",
  RUN_NOT_FOUND: "The requested run was not found.",
  RUN_CLOSED: "The requested run is already closed.",
  STORAGE_ERROR: "Local replay storage could not complete the request.",
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sha256(value) {
  return createHash("sha256").update(value).digest();
}

function hashesEqual(left, right) {
  const a = sha256(left);
  const b = sha256(right);
  return timingSafeEqual(a, b);
}

function isHash(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function isIdentifier(value, maxLength = 128) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength && /^[A-Za-z0-9_-]+$/.test(value);
}

function parseCookies(header) {
  const values = new Map();
  const duplicates = new Set();
  if (!header) return { values, duplicates };
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name) continue;
    if (values.has(name)) duplicates.add(name);
    values.set(name, value);
  }
  return { values, duplicates };
}

function cookieHeader(name, value, maxAgeMs) {
  const maxAge = Math.max(0, Math.floor(maxAgeMs / 1000));
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Strict${name === SESSION_COOKIE ? "; HttpOnly" : ""}`;
}

function validateHost(req, port) {
  const hosts = req.rawHeaders;
  let hostCount = 0;
  for (let index = 0; index < hosts.length; index += 2) {
    if (hosts[index].toLowerCase() === "host") hostCount += 1;
  }
  const host = req.headers.host;
  if (hostCount !== 1 || typeof host !== "string") {
    throw new HttpError(400, "INVALID_HOST", "A single valid Host header is required.");
  }
  const match = /^(127\.0\.0\.1|localhost)(?::([0-9]{1,5}))?$/i.exec(host);
  if (!match) throw new HttpError(403, "INVALID_HOST", "This host is not allowed.");
  const hostPort = match[2] ? Number(match[2]) : 80;
  if (hostPort !== port) throw new HttpError(403, "INVALID_HOST", "This host is not allowed.");
  return match[1].toLowerCase() === "localhost" ? "localhost" : "127.0.0.1";
}

function validateOrigin(req, hostname, port, required) {
  const origin = req.headers.origin;
  if (origin === undefined) {
    if (required) throw new HttpError(403, "INVALID_ORIGIN", "An Origin header is required.");
    return;
  }
  const expected = [`http://${hostname}:${port}`];
  if (port === 80) expected.push(`http://${hostname}`);
  if (typeof origin !== "string" || !expected.includes(origin)) {
    throw new HttpError(403, "INVALID_ORIGIN", "This origin is not allowed.");
  }
}

function validateFetchSite(req) {
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin") {
    throw new HttpError(403, "INVALID_ORIGIN", "Cross-site requests are not allowed.");
  }
}

function requireJsonContentType(req) {
  const contentType = req.headers["content-type"];
  if (typeof contentType !== "string" || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType)) {
    throw new HttpError(415, "INVALID_REQUEST", "Content-Type must be application/json.");
  }
}

async function readJsonBody(req) {
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (total > MAX_BODY_BYTES) throw new HttpError(413, "REQUEST_TOO_LARGE", "The request body is too large.");
  if (total === 0) throw new HttpError(400, "INVALID_REQUEST", "A JSON request body is required.");
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "INVALID_REQUEST", "The request body is not valid JSON.");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "INVALID_REQUEST", "The request body must be a JSON object.");
  }
  return value;
}

function singleQueryValue(url, name, maxLength) {
  const values = url.searchParams.getAll(name);
  if (values.length !== 1 || values[0].length === 0 || values[0].length > maxLength) {
    throw new HttpError(400, "INVALID_REQUEST", `A valid ${name} is required.`);
  }
  return values[0];
}

function storeErrorStatus(code) {
  if (["INVALID_PATH", "UNSUPPORTED_PATH", "SENSITIVE_FILE", "RUN_CLOSED"].includes(code)) return 400;
  if (code === "NOT_FOUND" || code === "RUN_NOT_FOUND") return 404;
  if (code === "CONFLICT" || code === "IDEMPOTENCY_CONFLICT") return 409;
  if (code === "INTEGRITY_ERROR" || code === "ENCRYPTION_UNAVAILABLE") return 422;
  return 500;
}

function sendJson(res, status, value, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

function sendError(res, error) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const storeCode = !(error instanceof HttpError) && typeof error?.code === "string" && ERROR_MESSAGES[error.code] ? error.code : null;
  const status = error instanceof HttpError ? error.status : storeCode ? storeErrorStatus(storeCode) : 500;
  const code = error instanceof HttpError ? error.code : storeCode ?? "INTERNAL_ERROR";
  const message = error instanceof HttpError ? error.message : storeCode ? ERROR_MESSAGES[storeCode] : "The local server could not complete the request.";
  sendJson(res, status, { error: { code, message } });
}

async function loadStaticAssets() {
  const definitions = [
    ["/", "index.html", "text/html; charset=utf-8"],
    ["/index.html", "index.html", "text/html; charset=utf-8"],
    ["/styles.css", "styles.css", "text/css; charset=utf-8"],
    ["/app.mjs", "app.mjs", "text/javascript; charset=utf-8"],
    ["/favicon.svg", "favicon.svg", "image/svg+xml"],
  ];
  const assets = new Map();
  for (const [route, filename, contentType] of definitions) {
    const body = await readFile(new URL(`./web/${filename}`, import.meta.url));
    assets.set(route, { body, contentType });
  }
  return assets;
}

export async function startWebServer({ store, port = 0, idleTimeoutMs = 15 * 60 * 1000 } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError("port must be an integer between 0 and 65535.");
  }
  if (!Number.isInteger(idleTimeoutMs) || idleTimeoutMs < 1 || idleTimeoutMs > MAX_TIMER_MS) {
    throw new TypeError("idleTimeoutMs must be a positive integer within the timer range.");
  }
  if (!store || typeof store.status !== "function" || typeof store.diff !== "function" || typeof store.restore !== "function") {
    throw new TypeError("store must provide status(), diff(), and restore().");
  }

  const assets = await loadStaticAssets();
  const code = randomBytes(32).toString("base64url");
  let codeRecord = { hash: sha256(code), expiresAt: Date.now() + CODE_TTL_MS };
  const sessions = new Map();
  const sessionAttempts = new Map();
  const restoreInflight = new Set();
  let activeRequests = 0;
  let closing = false;
  let closePromise = null;
  let idleTimer = null;
  let boundPort = 0;

  function touchIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    if (closing) return;
    if (activeRequests > 0) {
      idleTimer = setTimeout(touchIdleTimer, Math.min(idleTimeoutMs, 1000));
    } else {
      idleTimer = setTimeout(() => {
        void close();
      }, idleTimeoutMs);
    }
    idleTimer.unref?.();
  }

  function setSessionCookies(res, session, now) {
    const sessionAge = Math.min(idleTimeoutMs, session.absoluteExpiresAt - now);
    res.setHeader("Set-Cookie", [
      cookieHeader(SESSION_COOKIE, session.token, sessionAge),
      cookieHeader(CSRF_COOKIE, session.csrfToken, sessionAge),
    ]);
  }

  function authenticate(req, res) {
    const { values, duplicates } = parseCookies(req.headers.cookie);
    if (duplicates.has(SESSION_COOKIE) || duplicates.has(CSRF_COOKIE)) return null;
    const token = values.get(SESSION_COOKIE);
    if (typeof token !== "string" || token.length < 32 || token.length > 128) return null;
    const session = sessions.get(sha256(token).toString("hex"));
    if (!session) return null;
    const now = Date.now();
    if (now >= session.absoluteExpiresAt || now - session.lastSeenAt >= idleTimeoutMs) {
      sessions.delete(sha256(token).toString("hex"));
      return null;
    }
    session.lastSeenAt = now;
    setSessionCookies(res, session, now);
    return session;
  }

  function checkSessionRateLimit(req, res) {
    const key = req.socket.remoteAddress ?? "loopback";
    const now = Date.now();
    let attempts = sessionAttempts.get(key) ?? [];
    attempts = attempts.filter((timestamp) => now - timestamp < SESSION_ATTEMPT_WINDOW_MS);
    if (attempts.length >= SESSION_ATTEMPT_LIMIT) {
      const retryAfter = Math.max(1, Math.ceil((SESSION_ATTEMPT_WINDOW_MS - (now - attempts[0])) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      throw new HttpError(429, "RATE_LIMITED", "Too many session attempts. Try again shortly.");
    }
    attempts.push(now);
    sessionAttempts.set(key, attempts);
    if (sessionAttempts.size > 32) sessionAttempts.clear();
  }

  async function exchangeSession(req, res) {
    checkSessionRateLimit(req, res);
    requireJsonContentType(req);
    const body = await readJsonBody(req);
    if (typeof body.code !== "string" || body.code.length < 32 || body.code.length > 128) {
      throw new HttpError(401, "INVALID_CODE", "The one-time code is invalid or expired.");
    }
    if (!codeRecord || Date.now() >= codeRecord.expiresAt || !timingSafeEqual(sha256(body.code), codeRecord.hash)) {
      throw new HttpError(401, "INVALID_CODE", "The one-time code is invalid or expired.");
    }

    codeRecord = null;
    const token = randomBytes(32).toString("base64url");
    const csrfToken = randomBytes(32).toString("base64url");
    const now = Date.now();
    const session = {
      token,
      csrfToken,
      createdAt: now,
      lastSeenAt: now,
      absoluteExpiresAt: now + ABSOLUTE_SESSION_MS,
      restoreResults: new Map(),
    };
    sessions.set(sha256(token).toString("hex"), session);
    setSessionCookies(res, session, now);
    sendJson(res, 200, {
      csrfToken,
      idleTimeoutMs,
      absoluteTimeoutMs: ABSOLUTE_SESSION_MS,
    });
  }

  async function getStatus(req, res) {
    const session = authenticate(req, res);
    if (!session) throw new HttpError(401, "UNAUTHORIZED", "A valid local session is required.");
    const status = await store.status();
    sendJson(res, 200, { ...status, csrfToken: session.csrfToken });
  }

  async function getDiff(req, res, url) {
    const session = authenticate(req, res);
    if (!session) throw new HttpError(401, "UNAUTHORIZED", "A valid local session is required.");
    const snapshotId = singleQueryValue(url, "snapshotId", 128);
    const path = singleQueryValue(url, "path", 4096);
    if (!isIdentifier(snapshotId) || path.includes("\0")) {
      throw new HttpError(400, "INVALID_REQUEST", "A valid snapshotId and path are required.");
    }
    const diff = await store.diff({ snapshotId, path });
    sendJson(res, 200, diff);
  }

  async function postRestore(req, res) {
    const session = authenticate(req, res);
    if (!session) throw new HttpError(401, "UNAUTHORIZED", "A valid local session is required.");
    requireJsonContentType(req);
    const body = await readJsonBody(req);
    const snapshotId = body.snapshotId;
    const path = body.path;
    const expectedCurrentHash = body.expectedCurrentHash;
    const idempotencyKey = body.idempotencyKey;
    const csrfToken = body.csrfToken;
    const headerToken = req.headers["x-csrf-token"];
    const customHeaderToken = req.headers["x-agent-replay-csrf"];
    const { values: cookies, duplicates } = parseCookies(req.headers.cookie);
    const cookieToken = cookies.get(CSRF_COOKIE);

    if (!isIdentifier(snapshotId) || typeof path !== "string" || path.length === 0 || path.length > 4096 || path.includes("\0")) {
      throw new HttpError(400, "INVALID_REQUEST", "A valid snapshotId and path are required.");
    }
    if (!isHash(expectedCurrentHash)) {
      throw new HttpError(400, "INVALID_REQUEST", "A valid expectedCurrentHash is required.");
    }
    if (typeof idempotencyKey !== "string" || idempotencyKey.length === 0 || idempotencyKey.length > 256 || /[\u0000-\u001f\u007f]/.test(idempotencyKey)) {
      throw new HttpError(400, "INVALID_REQUEST", "A valid idempotencyKey is required.");
    }
    if (
      typeof headerToken !== "string"
      || typeof cookieToken !== "string"
      || duplicates.has(CSRF_COOKIE)
      || (csrfToken !== undefined && (typeof csrfToken !== "string" || !hashesEqual(csrfToken, session.csrfToken)))
      || (customHeaderToken !== undefined && (typeof customHeaderToken !== "string" || !hashesEqual(customHeaderToken, session.csrfToken)))
      || !hashesEqual(headerToken, session.csrfToken)
      || !hashesEqual(cookieToken, session.csrfToken)
    ) {
      throw new HttpError(403, "INVALID_CSRF", "The CSRF token is missing or invalid.");
    }

    const fingerprint = sha256(JSON.stringify({ snapshotId, path, expectedCurrentHash, idempotencyKey }));
    const previous = session.restoreResults.get(idempotencyKey);
    if (previous) {
      if (!timingSafeEqual(previous.fingerprint, fingerprint)) {
        throw new HttpError(409, "IDEMPOTENCY_CONFLICT", ERROR_MESSAGES.IDEMPOTENCY_CONFLICT);
      }
      sendJson(res, 200, previous.result);
      return;
    }

    const inflightKey = `${sha256(session.token).toString("hex")}:${idempotencyKey}`;
    if (restoreInflight.has(inflightKey)) {
      throw new HttpError(409, "REQUEST_IN_PROGRESS", "This restore is already in progress.");
    }
    restoreInflight.add(inflightKey);
    try {
      const result = await store.restore({ snapshotId, path, expectedCurrentHash, idempotencyKey });
      session.restoreResults.set(idempotencyKey, { fingerprint, result });
      if (session.restoreResults.size > 100) {
        session.restoreResults.delete(session.restoreResults.keys().next().value);
      }
      sendJson(res, 200, result);
    } finally {
      restoreInflight.delete(inflightKey);
    }
  }

  async function handleRequest(req, res) {
    res.setHeader("Content-Security-Policy", CSP);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");

    if (closing) throw new HttpError(503, "SERVER_CLOSING", "The local server is shutting down.");
    if (typeof req.url !== "string" || !req.url.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\")) {
      throw new HttpError(400, "INVALID_REQUEST", "The request target is invalid.");
    }
    const hostname = validateHost(req, boundPort);
    const url = new URL(req.url, `http://${hostname}:${boundPort}`);
    const method = req.method ?? "GET";
    const isPost = method === "POST";
    validateOrigin(req, hostname, boundPort, isPost);
    if (isPost) validateFetchSite(req);

    if (url.pathname === "/api/session" && isPost) {
      await exchangeSession(req, res);
      return;
    }
    if (url.pathname === "/api/status" && method === "GET") {
      await getStatus(req, res);
      return;
    }
    if (url.pathname === "/api/diff" && method === "GET") {
      await getDiff(req, res, url);
      return;
    }
    if (url.pathname === "/api/restore" && isPost) {
      await postRestore(req, res);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const allowed = url.pathname === "/api/session" ? "POST" : url.pathname === "/api/status" || url.pathname === "/api/diff" ? "GET" : url.pathname === "/api/restore" ? "POST" : null;
      if (allowed) {
        res.setHeader("Allow", allowed);
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "This method is not allowed.");
      }
      throw new HttpError(404, "NOT_FOUND", "The requested API was not found.");
    }

    const asset = assets.get(url.pathname);
    if (!asset) throw new HttpError(404, "NOT_FOUND", "The requested page was not found.");
    if (method !== "GET" && method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "This method is not allowed.");
    }
    res.writeHead(200, {
      "Content-Type": asset.contentType,
      "Content-Length": asset.body.length,
    });
    res.end(method === "HEAD" ? undefined : asset.body);
  }

  const server = http.createServer((req, res) => {
    activeRequests += 1;
    touchIdleTimer();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      activeRequests -= 1;
      touchIdleTimer();
    };
    res.once("finish", finish);
    res.once("close", finish);
    void handleRequest(req, res).catch((error) => {
      sendError(res, error);
    });
  });

  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 5_000;

  server.on("clientError", (_error, socket) => {
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
  });
  server.on("close", () => {
    closing = true;
    if (idleTimer) clearTimeout(idleTimer);
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });
  boundPort = server.address().port;
  touchIdleTimer();

  function close() {
    if (closePromise) return closePromise;
    closing = true;
    if (idleTimer) clearTimeout(idleTimer);
    sessions.clear();
    sessionAttempts.clear();
    restoreInflight.clear();
    closePromise = new Promise((resolve) => {
      let forceTimer = null;
      server.close(() => {
        if (forceTimer) clearTimeout(forceTimer);
        resolve();
      });
      server.closeIdleConnections?.();
      forceTimer = setTimeout(() => server.closeAllConnections?.(), 1000);
      forceTimer.unref?.();
    });
    return closePromise;
  }

  return {
    url: `http://127.0.0.1:${boundPort}/#code=${code}`,
    code,
    server,
    close,
  };
}
