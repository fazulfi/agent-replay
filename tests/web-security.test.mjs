import assert from 'node:assert/strict';
import test from 'node:test';

import { assertSecurityHeaders, startMockWebServer } from './helpers/web.mjs';

const xssScript = '<script>alert(1)</script>';
const xssImage = '<img src=x onerror=alert(1)>';

function mockStore() {
  const calls = { status: 0, diff: 0, restore: [] };
  return {
    calls,
    async status() {
      calls.status += 1;
      return {
        workspace: '/mock/workspace',
        lastSequence: 2,
        integrity: 'ok',
        runs: [{ runId: 'run-1', sessionId: xssImage, status: 'checkpointed', summary: xssScript }],
      };
    },
    async diff() {
      calls.diff += 1;
      return {
        path: 'xss.txt',
        before: xssScript,
        after: xssImage,
        unified: `-${xssScript}\n+${xssImage}\n`,
        restorable: true,
        currentHash: 'a'.repeat(64),
        expectedCurrentHash: 'b'.repeat(64),
      };
    },
    async restore(request) {
      calls.restore.push(request);
      return { status: 'restored', checkpointId: 'safety-1', path: request.path, hash: 'c'.repeat(64), sequence: 3 };
    },
  };
}

test('web server rejects Host spoofing and sends strict security headers', async (t) => {
  const store = mockStore();
  const web = await startMockWebServer(t, store);

  const response = await web.request('/', { headers: { host: 'evil.example' } });
  assert.equal(response.status, 403);
  assertSecurityHeaders(response);
  assert.equal(store.calls.status, 0);
});

test('web server validates Origin, CSRF token, and the custom CSRF header', async (t) => {
  const store = mockStore();
  const web = await startMockWebServer(t, store);
  const auth = await web.authenticate();
  const restoreBody = {
    snapshotId: 'snapshot-xss',
    path: 'xss.txt',
    expectedCurrentHash: 'b'.repeat(64),
    idempotencyKey: 'web-restore',
  };

  const missingToken = await web.request('/api/restore', {
    method: 'POST',
    cookies: auth.cookies,
    headers: { 'x-agent-replay-request': 'restore' },
    json: restoreBody,
  });
  assert.equal(missingToken.status, 403);
  assertSecurityHeaders(missingToken);

  const missingHeader = await web.request('/api/restore', {
    method: 'POST',
    cookies: auth.cookies,
    headers: { 'x-agent-replay-request': 'restore' },
    json: { ...restoreBody, csrfToken: auth.csrfToken },
  });
  assert.equal(missingHeader.status, 403);
  assertSecurityHeaders(missingHeader);

  const badOrigin = await web.request('/api/restore', {
    method: 'POST',
    cookies: auth.cookies,
    headers: {
      origin: 'https://evil.example',
      'x-agent-replay-request': 'restore',
      'x-csrf-token': auth.csrfToken,
    },
    json: { ...restoreBody, csrfToken: auth.csrfToken },
  });
  assert.equal(badOrigin.status, 403);
  assertSecurityHeaders(badOrigin);
  assert.equal(store.calls.restore.length, 0);

  const accepted = await web.request('/api/restore', {
    method: 'POST',
    cookies: auth.cookies,
    headers: {
      origin: web.origin,
      'x-agent-replay-request': 'restore',
      'x-csrf-token': auth.csrfToken,
    },
    json: { ...restoreBody, csrfToken: auth.csrfToken },
  });
  assert.equal(accepted.status, 200, await accepted.text());
  assertSecurityHeaders(accepted);
  assert.deepEqual(store.calls.restore, [restoreBody]);
});

test('web diff is JSON or escaped text and never renders file content as HTML', async (t) => {
  const store = mockStore();
  const web = await startMockWebServer(t, store);
  const auth = await web.authenticate();

  const diffResponse = await web.request('/api/diff?snapshotId=snapshot-xss&path=xss.txt', {
    cookies: auth.cookies,
  });
  assert.equal(diffResponse.status, 200);
  assertSecurityHeaders(diffResponse);
  assert.match(diffResponse.headers.get('content-type') ?? '', /^application\/json/);
  const diffBody = await diffResponse.json();
  assert.equal(diffBody.before, xssScript);
  assert.equal(diffBody.after, xssImage);
  assert.equal(store.calls.diff, 1);

  if (typeof web.web.renderDiff === 'function') {
    const rendered = await web.web.renderDiff(diffBody);
    assert.equal(rendered.includes(xssScript), false);
    assert.equal(rendered.includes(xssImage), false);
    assert.match(rendered, /&lt;script&gt;|\\u003cscript\\u003e/);
  }

  const page = await web.request('/', { cookies: auth.cookies });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.equal(html.includes(xssScript), false);
  assert.equal(html.includes(xssImage), false);
  assert.doesNotMatch(html, /<script[^>]+src=["']https?:\/\//i);
  assert.doesNotMatch(html, /<link[^>]+href=["']https?:\/\//i);
});
