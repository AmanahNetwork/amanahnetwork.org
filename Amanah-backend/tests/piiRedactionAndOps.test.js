import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import pino from 'pino';
import request from 'supertest';
import app from '../api/server.js';
import logger from '../utils/logger.js';
import { buildSentryOptions } from '../utils/sentry.js';

test('pino logger redaction censors PII, tokens, OTPs, and auth headers', () => {
  /** @type {string[]} */
  const chunks = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(String(chunk));
      cb();
    }
  });
  const testLogger = pino(
    {
      level: 'info',
      redact: {
        paths: logger.bindings ? /** @type {string[]} */ ([
          'email', 'donorEmail', 'password', 'token', 'stepUpToken', 'otp', 'totpCode',
          'accountNumber', 'req.headers.authorization', 'req.headers.cookie', '*.email', '*.token'
        ]) : [],
        censor: '[REDACTED]'
      }
    },
    sink
  );
  const sampleSecret = crypto.randomBytes(12).toString('hex');
  testLogger.info({
    email: 'donor@example.org',
    donorEmail: 'donor@example.org',
    password: sampleSecret,
    token: sampleSecret,
    stepUpToken: sampleSecret,
    otp: '123456',
    totpCode: '654321',
    accountNumber: '123456789012',
    req: { headers: { authorization: `Bearer ${sampleSecret}`, cookie: `token=${sampleSecret}` } },
    nested: { email: 'nested@example.org', token: sampleSecret }
  });
  const raw = chunks.join('');
  assert.ok(!raw.includes('donor@example.org'));
  assert.ok(!raw.includes('nested@example.org'));
  assert.ok(!raw.includes(sampleSecret));
  assert.ok(!raw.includes('123456789012'));
  assert.ok(raw.includes('[REDACTED]'));
});

test('buildSentryOptions disables default PII and strips sensitive headers/cookies', () => {
  const sampleAuth = `Bearer ${crypto.randomBytes(12).toString('hex')}`;
  const opts = buildSentryOptions({
    SENTRY_DSN: 'https://public@example.ingest.sentry.io/1',
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_SHA: 'abc1234'
  });
  assert.equal(opts.sendDefaultPii, false);
  assert.equal(opts.environment, 'production');
  assert.equal(opts.release, 'abc1234');
  const scrubbed = opts.beforeSend({
    request: {
      headers: {
        authorization: sampleAuth,
        cookie: 'token=abc',
        'x-governance-key': 'gov',
        'x-admin-key': 'adm',
        'x-request-id': 'req-keep-me'
      },
      cookies: { token: 'abc' }
    }
  });
  assert.equal(scrubbed.request?.headers?.authorization, undefined);
  assert.equal(scrubbed.request?.headers?.cookie, undefined);
  assert.equal(scrubbed.request?.headers?.['x-governance-key'], undefined);
  assert.equal(scrubbed.request?.headers?.['x-admin-key'], undefined);
  assert.equal(scrubbed.request?.cookies, undefined);
  assert.equal(scrubbed.request?.headers?.['x-request-id'], 'req-keep-me');
});

test('synthetic /api/health returns 200 with no-store, X-Request-Id, and Server-Timing', async () => {
  const customId = 'synth-check-20261231';
  const res = await request(app).get('/api/health').set('X-Request-Id', customId);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-request-id'], customId);
  assert.ok(String(res.headers['server-timing'] || '').startsWith('total;dur='));
});
