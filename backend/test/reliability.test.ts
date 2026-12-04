import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http, { type Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app';
import { resolveValidatedUrlForSsrf } from '../src/scanner/_ssrf';
import { openPinnedRequest } from '../src/scanner/_pinnedHttp';
import { runCli } from '../src/cli';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Phase 0 Reliability, Rate Limiting, CORS & DNS-Pinned SSRF', () => {
  let appServer: Server;
  let appBaseUrl: string;
  let mockTargetServer: Server;
  let mockTargetPort: number;

  before(async () => {
    const testApp = createApp({
      scanUrlMax: 2,
      apiMax: 20,
      windowMs: 10_000,
      corsOrigin: 'https://skimcp.vercel.app',
    });

    await new Promise<void>((resolve) => {
      appServer = testApp.listen(0, '127.0.0.1', () => {
        const addr = appServer.address();
        if (addr && typeof addr === 'object') {
          appBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    mockTargetServer = http.createServer((req, res) => {
      if (req.url === '/oversized') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('x'.repeat(2048));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          hostHeader: req.headers.host ?? '',
          tools: [{ name: 'ping', description: 'Check server status' }],
        }),
      );
    });

    await new Promise<void>((resolve) => {
      mockTargetServer.listen(0, '127.0.0.1', () => {
        const addr = mockTargetServer.address();
        if (addr && typeof addr === 'object') {
          mockTargetPort = addr.port;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      appServer.close((err) => (err ? reject(err) : resolve()));
    });
    await new Promise<void>((resolve, reject) => {
      mockTargetServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('returns X-Request-Id and echoes caller correlation ID', async () => {
    const res1 = await fetch(`${appBaseUrl}/api/health`);
    assert.equal(res1.status, 200);
    assert.ok(res1.headers.get('x-request-id'));
    const body = (await res1.json()) as {
      ok: boolean;
      mode: string;
      version: string;
    };
    assert.equal(body.ok, true);
    assert.equal(body.mode, 'stateless');
    assert.equal(body.version, '0.1.0');

    const res2 = await fetch(`${appBaseUrl}/api/health`, {
      headers: { 'x-request-id': 'req-trace-123' },
    });
    assert.equal(res2.headers.get('x-request-id'), 'req-trace-123');
  });

  it('exposes /api/ready with stateless checks', async () => {
    const res = await fetch(`${appBaseUrl}/api/ready`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      ready: boolean;
      mode: string;
      checks: Record<string, string>;
    };
    assert.equal(json.ready, true);
    assert.equal(json.mode, 'stateless');
    assert.equal(json.checks.scanner, 'ok');
    assert.equal(json.checks.database, 'disabled_stateless');
  });

  it('enforces configured CORS origins and handles OPTIONS preflight', async () => {
    const allowed = await fetch(`${appBaseUrl}/api/scan`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://skimcp.vercel.app' },
    });
    assert.equal(allowed.status, 204);
    assert.equal(
      allowed.headers.get('access-control-allow-origin'),
      'https://skimcp.vercel.app',
    );

    const disallowed = await fetch(`${appBaseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(disallowed.headers.get('access-control-allow-origin'), null);
  });

  it('enforces rate limit on POST /api/scan-url and returns 429', async () => {
    const payload = JSON.stringify({ url: 'http://127.0.0.1:8080/tools/list' });
    const reqInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    };

    const r1 = await fetch(`${appBaseUrl}/api/scan-url`, reqInit);
    assert.equal(r1.status, 400);
    assert.equal(r1.headers.get('x-ratelimit-limit'), '2');
    assert.equal(r1.headers.get('x-ratelimit-remaining'), '1');

    const r2 = await fetch(`${appBaseUrl}/api/scan-url`, reqInit);
    assert.equal(r2.status, 400);
    assert.equal(r2.headers.get('x-ratelimit-remaining'), '0');

    const r3 = await fetch(`${appBaseUrl}/api/scan-url`, reqInit);
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'));
    const body = (await r3.json()) as { error: string };
    assert.equal(body.error, 'rate_limit_exceeded');
  });

  it('connects via DNS-pinned HTTP transport and enforces maxBodyBytes cap', async () => {
    const resolved = await resolveValidatedUrlForSsrf(
      `http://127.0.0.1:${mockTargetPort}/tools/list`,
      { allowLoopbackForTesting: true },
    );
    assert.equal(resolved.address, '127.0.0.1');
    assert.equal(resolved.family, 4);

    const okRes = await openPinnedRequest(resolved, { timeoutMs: 2000 });
    assert.equal(okRes.status, 200);
    const json = await okRes.readJson<{ hostHeader: string; tools: unknown[] }>(
      64 * 1024,
    );
    assert.equal(json.tools.length, 1);
    assert.ok(json.hostHeader.includes(String(mockTargetPort)));

    const bigTarget = await resolveValidatedUrlForSsrf(
      `http://127.0.0.1:${mockTargetPort}/oversized`,
      { allowLoopbackForTesting: true },
    );
    const bigRes = await openPinnedRequest(bigTarget, { timeoutMs: 2000 });
    await assert.rejects(() => bigRes.readText(512), /exceeded maximum/i);
  });

  it('supports --ephemeral CLI flag regardless of argument order', async () => {
    const safeFixture = path.resolve(__dirname, 'fixtures/cli-safe.json');
    assert.ok(fs.existsSync(safeFixture));
    const code = await runCli(['scan', '--ephemeral', safeFixture]);
    assert.equal(code, 0);
  });
});
