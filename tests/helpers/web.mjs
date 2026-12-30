import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { projectRoot } from '../helpers.mjs';

const testOneTimeCode = 'test-only-one-time-code-0123456789abcdef';

export async function startMockWebServer(t, store) {
  const moduleUrl = pathToFileURL(path.join(projectRoot, 'server', 'web-server.mjs')).href;
  const web = await import(moduleUrl);
  const factory = web.createWebServer ?? web.startWebServer;
  assert.equal(typeof factory, 'function', 'server/web-server.mjs must export createWebServer or startWebServer');

  const instance = await factory({
    store,
    host: '127.0.0.1',
    port: 0,
    oneTimeCode: testOneTimeCode,
    authCode: testOneTimeCode,
    code: testOneTimeCode,
  });
  const server = instance?.server ?? instance;
  assert.equal(typeof server?.on, 'function', 'web server factory must return an HTTP server or { server }');
  if (!server.listening) {
    await Promise.race([
      once(server, 'listening'),
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error('web server did not start')), 5_000);
        timer.unref();
      }),
    ]);
  }
  const address = server.address();
  assert.equal(typeof address?.port, 'number', 'web server must listen on a TCP port');
  const origin = `http://127.0.0.1:${address.port}`;
  const url = instance?.url ?? `${origin}/`;
  const close = instance?.close ?? instance?.stop ?? (async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  t.after(async () => close());

  async function authenticate() {
    const explicitCookie = instance?.cookie ?? instance?.authCookie;
    const explicitToken = instance?.csrfToken ?? instance.csrfTokenValue;
    if (explicitCookie) return { cookies: [explicitCookie], csrfToken: explicitToken };

    const response = await request('/api/session', {
      method: 'POST',
      headers: { origin, 'x-agent-replay-request': 'session' },
      json: { code: instance?.oneTimeCode ?? instance?.code ?? testOneTimeCode },
    });
    assert.equal(response.status, 200, `session exchange failed with ${response.status}`);
    const body = await response.json();
    const setCookies = response.headers.getSetCookie();
    const cookies = setCookies.map((cookie) => cookie.split(';', 1)[0]);
    assert.ok(cookies.length > 0, 'session exchange must set an authentication cookie');
    return { cookies, csrfToken: body.csrfToken ?? body.csrf ?? instance?.csrfToken };
  }

  async function request(requestPath, options = {}) {
    const headers = new Headers(options.headers);
    if (options.cookies?.length) headers.set('cookie', options.cookies.join('; '));
    if (options.json !== undefined) {
      headers.set('content-type', 'application/json');
      options.body = JSON.stringify(options.json);
    }
    return new Promise((resolve, reject) => {
      const req = http.request(new URL(requestPath, url), {
        method: options.method ?? 'GET',
        headers: Object.fromEntries(headers.entries()),
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode,
            headers: {
              get(name) {
                const value = res.headers[name.toLowerCase()];
                return Array.isArray(value) ? value.join(', ') : value ?? null;
              },
              getSetCookie() {
                return res.headers['set-cookie'] ?? [];
              },
            },
            async json() {
              return JSON.parse(text);
            },
            async text() {
              return text;
            },
          });
        });
      });
      req.on('error', reject);
      if (options.body !== undefined) req.write(options.body);
      req.end();
    });
  }

  return { web, instance, server, origin, url, authenticate, request };
}

export function assertSecurityHeaders(response) {
  const csp = response.headers.get('content-security-policy') ?? '';
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
}
