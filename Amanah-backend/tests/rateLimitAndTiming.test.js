import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../api/server.js';
import { createRedisRateLimitStore } from '../services/rateLimitStore.js';

/** @param {unknown} header */
const assertServerTimingHeader = (header) => {
  const val = String(header || '');
  assert.ok(val.startsWith('total;dur='), `expected Server-Timing prefix, got: ${val}`);
  const num = Number(val.slice('total;dur='.length));
  assert.ok(Number.isFinite(num) && num >= 0, `expected non-negative duration, got: ${val}`);
};

test('GET / emits Server-Timing and Cache-Control s-maxage headers', async () => {
  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  assertServerTimingHeader(res.headers['server-timing']);
  const cc = res.headers['cache-control'] || '';
  assert.match(cc, /s-maxage=60/);
  assert.match(cc, /stale-while-revalidate=300/);
});

test('GET /api/health emits Server-Timing and Cache-Control: no-store', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assertServerTimingHeader(res.headers['server-timing']);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('TWO_TIER_RATE_LIMIT=true uses bounded L1 memory store only for tier l1-read', async () => {
  const prevFlag = process.env.TWO_TIER_RATE_LIMIT;
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    process.env.TWO_TIER_RATE_LIMIT = 'true';
    process.env.UPSTASH_REDIS_REST_URL = 'https://invalid.local.example';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'dummy-token-not-real';

    const l1Store = createRedisRateLimitStore(60_000, { prefix: 't_l1', tier: 'l1-read' });
    assert.ok(l1Store);
    assert.equal(l1Store.localKeys, true);
    const first = await l1Store.increment('10.0.0.1');
    const second = await l1Store.increment('10.0.0.1');
    assert.equal(first.totalHits, 1);
    assert.equal(second.totalHits, 2);

    const failClosedStore = createRedisRateLimitStore(60_000, {
      prefix: 't_fc',
      failurePolicy: 'fail-closed'
    });
    assert.ok(failClosedStore);
    assert.equal(failClosedStore.localKeys, false);

    // Rollback check: unsetting TWO_TIER_RATE_LIMIT reverts l1-read back to Redis L2
    process.env.TWO_TIER_RATE_LIMIT = 'false';
    const rolledBack = createRedisRateLimitStore(60_000, { prefix: 't_l1_rb', tier: 'l1-read' });
    assert.ok(rolledBack);
    assert.equal(rolledBack.localKeys, false);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevFlag === undefined) delete process.env.TWO_TIER_RATE_LIMIT;
    else process.env.TWO_TIER_RATE_LIMIT = prevFlag;
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
  }
});
