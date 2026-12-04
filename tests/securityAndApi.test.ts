import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createApp } from '../server.ts';
import { fetchWithCircuitAndRetry, validateExternalWorkerUrl } from '../server/utils/http.ts';
import {
  ADMIN_EMAIL,
  constantTimeCompare,
  createRateLimiter,
  createRequireAdmin,
  requireCronSecret,
  requireWebhookSecret,
  verifyFirebaseIdToken,
} from '../server/middleware/auth.ts';
import { AppError, errorHandlerMiddleware } from '../server/utils/errors.ts';
import { loadTgConfigFromDisk, sanitizeTelegramLogText } from '../server/services/telegramAlertService.ts';
import worker from '../cloudflare-worker.js';

function b64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signTestJwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = 'test-kid-1'
): string {
  const header = b64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const body = b64Url(JSON.stringify(payload));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`, 'utf8'), privateKey);
  return `${header}.${body}.${b64Url(sig)}`;
}

describe('SSRF Protection, Redirect Blocking & Cryptographic Utilities', () => {
  let redirectServer: http.Server;
  let redirectBaseUrl = '';

  before(async () => {
    redirectServer = http.createServer((req, res) => {
      if (req.url === '/redirect-metadata') {
        res.statusCode = 302;
        res.setHeader('Location', 'http://169.254.169.254/latest/meta-data');
        res.end();
        return;
      }
      if (req.url === '/redirect-ipv6-loopback') {
        res.statusCode = 301;
        res.setHeader('Location', 'https://[::ffff:7f00:1]/secret');
        res.end();
        return;
      }
      res.statusCode = 200;
      res.end('ok');
    });
    await new Promise<void>(resolve => {
      redirectServer.listen(0, '127.0.0.1', () => {
        const addr = redirectServer.address() as AddressInfo;
        redirectBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>(resolve => redirectServer.close(() => resolve()));
  });

  it('allows valid HTTPS worker URLs and blocks private/loopback/IPv6-mapped/metadata/non-HTTPS URLs', () => {
    assert.equal(
      validateExternalWorkerUrl('https://my-worker.example.workers.dev/'),
      'https://my-worker.example.workers.dev'
    );

    const badUrls = [
      'http://my-worker.example.workers.dev',
      'https://user:pass@my-worker.example.workers.dev',
      'https://my-worker.example.workers.dev:8443',
      'https://localhost/test',
      'https://127.0.0.1/latest',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1/internal',
      'https://192.168.1.50/latest',
      'https://[::1]/latest',
      'https://[::ffff:7f00:1]/latest',
      'https://[::ffff:a9fe:a9fe]/latest',
      'https://[fc00::1]/latest',
      'https://[fe80::1]/latest',
      'https://[64:ff9b::7f00:1]/latest',
      'https://[2002:7f00:1::]/latest',
      'https://metadata.google.internal/computeMetadata/v1',
      'https://host.docker.internal/latest',
      'https://db.corp/secret',
    ];

    for (const url of badUrls) {
      assert.throws(() => validateExternalWorkerUrl(url), (err: unknown) => {
        return err instanceof AppError && err.code === 'SSRF_BLOCKED' && err.statusCode === 400;
      });
    }
  });

  it('rejects HTTP redirects by default and blocks redirects to internal/metadata destinations', async () => {
    await assert.rejects(
      () =>
        fetchWithCircuitAndRetry(`${redirectBaseUrl}/redirect-metadata`, {}, { retries: 0, allowRedirects: false }),
      (err: unknown) => err instanceof AppError && err.code === 'SSRF_BLOCKED'
    );

    await assert.rejects(
      () =>
        fetchWithCircuitAndRetry(`${redirectBaseUrl}/redirect-metadata`, {}, { retries: 0, allowRedirects: true }),
      (err: unknown) => err instanceof AppError && err.code === 'SSRF_BLOCKED'
    );

    await assert.rejects(
      () =>
        fetchWithCircuitAndRetry(`${redirectBaseUrl}/redirect-ipv6-loopback`, {}, { retries: 0, allowRedirects: true }),
      (err: unknown) => err instanceof AppError && err.code === 'SSRF_BLOCKED'
    );
  });

  it('compares secrets cleanly in constant time', () => {
    assert.equal(constantTimeCompare('secret-abc', 'secret-abc'), true);
    assert.equal(constantTimeCompare('secret-abc', 'secret-xyz'), false);
    assert.equal(constantTimeCompare('short', 'longer-secret'), false);
    assert.equal(constantTimeCompare('', ''), false);
  });
});

describe('Firebase ID Token Verification & Admin Middleware', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = publicKey.export({ format: 'jwk' }) as crypto.JsonWebKey;
  const projectId = 'steel-surf-053bd';
  const nowSec = 1_775_000_000;

  it('verifies authentic signed ID tokens and rejects tampered/expired/wrong-audience tokens', async () => {
    const validToken = signTestJwt(
      {
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: 'uid-owner-123',
        email: ADMIN_EMAIL,
        email_verified: true,
        name: 'Dan',
        iat: nowSec - 60,
        exp: nowSec + 3000,
      },
      privateKey
    );

    const verified = await verifyFirebaseIdToken(validToken, {
      projectId,
      nowSec,
      getKeyByKid: async kid => (kid === 'test-kid-1' ? publicJwk : null),
    });
    assert.equal(verified.uid, 'uid-owner-123');
    assert.equal(verified.email, ADMIN_EMAIL);
    assert.equal(verified.emailVerified, true);

    const wrongAudToken = signTestJwt(
      {
        iss: `https://securetoken.google.com/${projectId}`,
        aud: 'wrong-project',
        sub: 'uid-1',
        iat: nowSec - 10,
        exp: nowSec + 1000,
      },
      privateKey
    );
    await assert.rejects(
      () =>
        verifyFirebaseIdToken(wrongAudToken, {
          projectId,
          nowSec,
          getKeyByKid: async () => publicJwk,
        }),
      (err: unknown) => err instanceof AppError && err.code === 'UNAUTHORIZED'
    );

    const expiredToken = signTestJwt(
      {
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: 'uid-1',
        iat: nowSec - 4000,
        exp: nowSec - 60,
      },
      privateKey
    );
    await assert.rejects(
      () =>
        verifyFirebaseIdToken(expiredToken, {
          projectId,
          nowSec,
          getKeyByKid: async () => publicJwk,
        }),
      (err: unknown) => err instanceof AppError && err.code === 'UNAUTHORIZED'
    );

    const tampered = validToken.slice(0, -4) + 'AAAA';
    await assert.rejects(
      () =>
        verifyFirebaseIdToken(tampered, {
          projectId,
          nowSec,
          getKeyByKid: async () => publicJwk,
        }),
      (err: unknown) => err instanceof AppError && err.code === 'UNAUTHORIZED'
    );
  });

  it('rejects non-admin authenticated users in requireAdmin middleware', async () => {
    const middleware = createRequireAdmin('owner@arahmarket.test');
    let passedErr: unknown = null;
    middleware(
      {
        user: { uid: 'u1', email: 'intruder@example.com', emailVerified: true },
      } as any,
      {} as any,
      err => {
        passedErr = err;
      }
    );
    assert.ok(passedErr instanceof AppError);
    assert.equal((passedErr as AppError).statusCode, 403);
    assert.equal((passedErr as AppError).code, 'FORBIDDEN');
  });
});

describe('HTTP API Security, Fail-Closed Secrets, CSP/HSTS & Rate Limiting', () => {
  let server: http.Server;
  let baseUrl = '';
  let origFlowKey: string | undefined;
  let origCronSecret: string | undefined;
  let origAllowDev: string | undefined;

  before(async () => {
    origFlowKey = process.env.FLOW_API_KEY;
    origCronSecret = process.env.CRON_SECRET;
    origAllowDev = process.env.ALLOW_INSECURE_DEV_SECRETS;
    delete process.env.FLOW_API_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.ALLOW_INSECURE_DEV_SECRETS;

    const app = createApp();
    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (origFlowKey !== undefined) process.env.FLOW_API_KEY = origFlowKey;
    else delete process.env.FLOW_API_KEY;
    if (origCronSecret !== undefined) process.env.CRON_SECRET = origCronSecret;
    else delete process.env.CRON_SECRET;
    if (origAllowDev !== undefined) process.env.ALLOW_INSECURE_DEV_SECRETS = origAllowDev;
    else delete process.env.ALLOW_INSECURE_DEV_SECRETS;

    await new Promise<void>(resolve => {
      server.close(() => resolve());
    });
  });

  it('serves /api/health and OpenAPI 3.0.3 with CSP, COOP, HSTS (HTTPS), and RateLimit headers', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.ok(healthRes.headers.get('content-security-policy')?.includes("object-src 'none'"));
    assert.ok(healthRes.headers.get('strict-transport-security')?.includes('max-age=31536000'));
    assert.ok(healthRes.headers.get('ratelimit-limit'));
    assert.ok(healthRes.headers.get('x-request-id'));
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const docsRes = await fetch(`${baseUrl}/api/docs/openapi.json`);
    assert.equal(docsRes.status, 200);
    const spec = await docsRes.json();
    assert.equal(spec.openapi, '3.0.3');
    assert.ok(spec.paths['/api/health']);
    assert.ok(spec.paths['/api/telegram/auto-status']);
  });

  it('requires auth on analyze-event-news, admin on test-connection, and blocks untrusted workerUrl overrides', async () => {
    const notFoundRes = await fetch(`${baseUrl}/api/non-existent-endpoint`);
    assert.equal(notFoundRes.status, 404);
    const nfBody = await notFoundRes.json();
    assert.equal(nfBody.ok, false);
    assert.equal(nfBody.error.code, 'NOT_FOUND');

    const badPairRes = await fetch(`${baseUrl}/api/pair-sentiment-7d?pair=INVALID`);
    assert.equal(badPairRes.status, 400);
    assert.equal((await badPairRes.json()).error.code, 'VALIDATION_ERROR');

    const ssrfRes = await fetch(
      `${baseUrl}/api/flow-monitor/latest?workerUrl=${encodeURIComponent('http://169.254.169.254/latest')}`
    );
    assert.equal(ssrfRes.status, 400);
    assert.equal((await ssrfRes.json()).error.code, 'SSRF_BLOCKED');

    const untrustedWorkerOverride = await fetch(
      `${baseUrl}/api/flow-monitor/latest?workerUrl=${encodeURIComponent('https://attacker.workers.dev')}`
    );
    assert.equal(untrustedWorkerOverride.status, 401);
    assert.equal((await untrustedWorkerOverride.json()).error.code, 'UNAUTHORIZED');

    const unauthAnalyzeRes = await fetch(`${baseUrl}/api/analyze-event-news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: { title: 'US CPI', currency: 'USD' } }),
    });
    assert.equal(unauthAnalyzeRes.status, 401);
    assert.equal((await unauthAnalyzeRes.json()).error.code, 'UNAUTHORIZED');

    const unauthAdminRes = await fetch(`${baseUrl}/api/telegram/auto-status`);
    assert.equal(unauthAdminRes.status, 401);
    assert.equal((await unauthAdminRes.json()).error.code, 'UNAUTHORIZED');

    const unauthTestConnRes = await fetch(`${baseUrl}/api/flow-monitor/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workerUrl: 'https://example.workers.dev' }),
    });
    assert.equal(unauthTestConnRes.status, 401);

    const badJsonRes = await fetch(`${baseUrl}/api/analyze-event-news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);
    assert.equal((await badJsonRes.json()).error.code, 'VALIDATION_ERROR');
  });

  it('fails closed on webhook and cron secrets when unset and rejects query-param authentication', async () => {
    delete process.env.FLOW_API_KEY;
    delete process.env.CRON_SECRET;

    const missingWebhookRes = await fetch(`${baseUrl}/fm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingWebhookRes.status, 403);
    assert.equal((await missingWebhookRes.json()).error.code, 'FORBIDDEN');

    const missingCronRes = await fetch(`${baseUrl}/api/telegram/cron`);
    assert.equal(missingCronRes.status, 403);
    assert.equal((await missingCronRes.json()).error.code, 'FORBIDDEN');

    process.env.FLOW_API_KEY = 'super-webhook-secret';
    process.env.CRON_SECRET = 'super-cron-secret';

    const queryAuthWebhook = await fetch(`${baseUrl}/fm?apiKey=super-webhook-secret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(queryAuthWebhook.status, 401);

    const queryAuthCron = await fetch(`${baseUrl}/api/telegram/cron?key=super-cron-secret`);
    assert.equal(queryAuthCron.status, 401);

    const validHeaderWebhook = await fetch(`${baseUrl}/fm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': 'super-webhook-secret' },
      body: JSON.stringify({}),
    });
    // Auth passes and hits payload validation (400), never 401/403
    assert.equal(validHeaderWebhook.status, 400);

    // Direct middleware verification for fail-closed behavior
    delete process.env.FLOW_API_KEY;
    let errWebhook: unknown = null;
    requireWebhookSecret({ header: () => '' } as any, {} as any, e => {
      errWebhook = e;
    });
    assert.ok(errWebhook instanceof AppError && errWebhook.statusCode === 403);

    delete process.env.CRON_SECRET;
    let errCron: unknown = null;
    requireCronSecret({ header: () => '' } as any, {} as any, e => {
      errCron = e;
    });
    assert.ok(errCron instanceof AppError && errCron.statusCode === 403);
  });

  it('enforces rate limiting with 429 RATE_LIMITED and Retry-After header', async () => {
    const miniApp = express();
    miniApp.get('/limited', createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'test-rl' }), (_req, res) => {
      res.json({ ok: true });
    });
    miniApp.use(errorHandlerMiddleware);

    const miniServer = await new Promise<http.Server>(resolve => {
      const s = miniApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (miniServer.address() as AddressInfo).port;
      const r1 = await fetch(`http://127.0.0.1:${port}/limited`);
      const r2 = await fetch(`http://127.0.0.1:${port}/limited`);
      const r3 = await fetch(`http://127.0.0.1:${port}/limited`);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429);
      assert.ok(r3.headers.get('retry-after'));
      const b3 = await r3.json();
      assert.equal(b3.error.code, 'RATE_LIMITED');
    } finally {
      await new Promise<void>(resolve => miniServer.close(() => resolve()));
    }
  });
});

describe('Cloudflare Worker Auth, CORS Restriction & Telegram Secret Hygiene', () => {
  function createMockKv() {
    const store = new Map<string, string>();
    return {
      store,
      async get(key: string, opts?: { type?: string }) {
        const val = store.get(key);
        if (val === undefined) return null;
        return opts?.type === 'json' ? JSON.parse(val) : val;
      },
      async put(key: string, val: string) {
        store.set(key, val);
      },
    };
  }

  it('requires FLOW_API_KEY on /tg-status, blocks query auth, restricts CORS, and excludes secrets from KV', async () => {
    const kv = createMockKv();
    const ctx = { waitUntil: () => {} };
    const callWorker = async (req: Request, envObj: Record<string, unknown>): Promise<Response> => {
      const res = await worker.fetch(req, envObj, ctx);
      assert.ok(res, 'Worker should always return a Response');
      return res;
    };

    // 1. Missing FLOW_API_KEY fails closed (503)
    const missingKeyRes = await callWorker(
      new Request('https://worker.example.workers.dev/tg-status'),
      { DASHBOARD_KV: kv, ALLOWED_ORIGIN: 'https://arahmarket.app' }
    );
    assert.equal(missingKeyRes.status, 503);

    const env = {
      DASHBOARD_KV: kv,
      FLOW_API_KEY: 'worker-secret-xyz',
      TG_BOT_TOKEN: '123456789:TEST_SECRET_TOKEN_VALUE',
      TG_CHAT_ID: '9988776655',
      ALLOWED_ORIGIN: 'https://arahmarket.app, https://staging.arahmarket.app',
    };

    // 2. CORS preflight denies unapproved origin (403) and allows approved origin without wildcard
    const badCorsRes = await callWorker(
      new Request('https://worker.example.workers.dev/latest', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env
    );
    assert.equal(badCorsRes.status, 403);
    assert.equal(badCorsRes.headers.get('access-control-allow-origin'), null);

    const goodCorsRes = await callWorker(
      new Request('https://worker.example.workers.dev/latest', {
        method: 'OPTIONS',
        headers: { Origin: 'https://arahmarket.app' },
      }),
      env
    );
    assert.equal(goodCorsRes.status, 204);
    assert.equal(goodCorsRes.headers.get('access-control-allow-origin'), 'https://arahmarket.app');
    assert.equal(goodCorsRes.headers.get('vary'), 'Origin');

    // 3. Query-parameter authentication (?key=) is rejected with 401
    const queryKeyRes = await callWorker(
      new Request('https://worker.example.workers.dev/tg-status?key=worker-secret-xyz'),
      env
    );
    assert.equal(queryKeyRes.status, 401);

    // 4. Valid X-Api-Key succeeds and returns masked secrets only
    const validStatusRes = await callWorker(
      new Request('https://worker.example.workers.dev/tg-status', {
        headers: { 'X-Api-Key': 'worker-secret-xyz' },
      }),
      env
    );
    assert.equal(validStatusRes.status, 200);
    const statusJson = (await validStatusRes.json()) as any;
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.configured, true);
    assert.equal(JSON.stringify(statusJson).includes('TEST_SECRET_TOKEN_VALUE'), false);
    assert.equal(JSON.stringify(statusJson).includes('9988776655'), false);

    // 5. POST /tg-config never persists botToken or chatId in DASHBOARD_KV
    const cfgRes = await callWorker(
      new Request('https://worker.example.workers.dev/tg-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': 'worker-secret-xyz' },
        body: JSON.stringify({
          enabled: true,
          botToken: '111111:SHOULD_NOT_BE_STORED_IN_KV',
          chatId: '444555666',
          requireAPlusQuality: true,
        }),
      }),
      env
    );
    assert.equal(cfgRes.status, 200);
    const rawKv = kv.store.get('arahmarket:tg:config') || '';
    assert.equal(rawKv.includes('botToken'), false);
    assert.equal(rawKv.includes('chatId'), false);
    assert.equal(rawKv.includes('SHOULD_NOT_BE_STORED_IN_KV'), false);
  });

  it('redacts Telegram bot tokens from log messages and strips secrets from disk config', () => {
    const redacted = sanitizeTelegramLogText(
      'Failed POST https://api.telegram.org/bot12345678:AAHSecretTokenValueHere12345/sendMessage'
    );
    assert.equal(redacted.includes('AAHSecretTokenValueHere12345'), false);
    assert.ok(redacted.includes('/bot[REDACTED]'));

    loadTgConfigFromDisk();
    if (fs.existsSync('.tg-runtime/tg_config.json')) {
      const diskJson = JSON.parse(fs.readFileSync('.tg-runtime/tg_config.json', 'utf8'));
      assert.equal('botToken' in diskJson, false);
      assert.equal('chatId' in diskJson, false);
    }
  });
});
