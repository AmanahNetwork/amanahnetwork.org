import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSentryOptions } from '../utils/sentry.js';

test('buildSentryOptions uses Vercel env and commit SHA when present', () => {
  const opts = buildSentryOptions({
    SENTRY_DSN: ' https://example@sentry.io/1 ',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_SHA: 'abc123def456',
    SENTRY_TRACES_SAMPLE_RATE: '0.25'
  });

  assert.equal(opts.dsn, 'https://example@sentry.io/1');
  assert.equal(opts.environment, 'preview');
  assert.equal(opts.release, 'abc123def456');
  assert.equal(opts.tracesSampleRate, 0.25);
  assert.equal(opts.sendDefaultPii, false);
});

test('buildSentryOptions prefers explicit SENTRY_ENV and SENTRY_RELEASE overrides', () => {
  const opts = buildSentryOptions({
    SENTRY_DSN: 'https://example@sentry.io/2',
    SENTRY_ENV: 'staging',
    VERCEL_ENV: 'preview',
    SENTRY_RELEASE: 'v2.1.0',
    VERCEL_GIT_COMMIT_SHA: 'ignored-sha',
    SENTRY_TRACES_SAMPLE_RATE: 'invalid'
  });

  assert.equal(opts.environment, 'staging');
  assert.equal(opts.release, 'v2.1.0');
  assert.equal(opts.tracesSampleRate, 0.1);
});

test('buildSentryOptions omits release when unset and clamps invalid sample rates to 0.1', () => {
  const opts = buildSentryOptions({
    NODE_ENV: 'test',
    SENTRY_TRACES_SAMPLE_RATE: '2.5'
  });

  assert.equal(opts.dsn, '');
  assert.equal(opts.environment, 'test');
  assert.equal('release' in opts, false);
  assert.equal(opts.tracesSampleRate, 0.1);
});

test('buildSentryOptions beforeSend strips sensitive headers and cookies', () => {
  const opts = buildSentryOptions({ SENTRY_DSN: 'https://example@sentry.io/3' });
  const event = {
    request: {
      headers: {
        authorization: 'Bearer secret',
        cookie: 'sid=abc',
        'x-governance-key': 'gov',
        'x-admin-key': 'adm',
        'user-agent': 'keep-me'
      },
      cookies: { sid: 'abc' }
    }
  };

  const sanitized = opts.beforeSend(event);
  assert.equal(sanitized.request.headers.authorization, undefined);
  assert.equal(sanitized.request.headers.cookie, undefined);
  assert.equal(sanitized.request.headers['x-governance-key'], undefined);
  assert.equal(sanitized.request.headers['x-admin-key'], undefined);
  assert.equal(sanitized.request.headers['user-agent'], 'keep-me');
  assert.equal(sanitized.request.cookies, undefined);
});
