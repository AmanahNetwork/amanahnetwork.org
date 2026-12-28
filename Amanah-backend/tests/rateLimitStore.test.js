import test from 'node:test';
import assert from 'node:assert/strict';
import { createRedisRateLimitStore } from '../services/rateLimitStore.js';

test('1. Non-production without Redis env vars returns undefined (default MemoryStore)', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    process.env.NODE_ENV = 'test';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const store = createRedisRateLimitStore(60000, { prefix: 'test_dev' });
    assert.equal(store, undefined);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
  }
});

test('2. Production fail-closed policy blocks requests when Redis is unconfigured', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const store = createRedisRateLimitStore(60000, {
      prefix: 'test_vault',
      failurePolicy: 'fail-closed'
    });
    const res = await store.increment('1.2.3.4');
    assert.equal(res.totalHits, Number.MAX_SAFE_INTEGER);
    assert.ok(res.resetTime instanceof Date);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
  }
});

test('3. Production local-fallback policy enforces bounded in-memory counts when Redis is unconfigured', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const store = createRedisRateLimitStore(60000, {
      prefix: 'test_api',
      failurePolicy: 'local-fallback'
    });
    const r1 = await store.increment('1.2.3.4');
    const r2 = await store.increment('1.2.3.4');
    assert.equal(r1.totalHits, 1);
    assert.equal(r2.totalHits, 2);
    await store.decrement('1.2.3.4');
    const r3 = await store.increment('1.2.3.4');
    assert.equal(r3.totalHits, 2);
    await store.resetKey('1.2.3.4');
    const r4 = await store.increment('1.2.3.4');
    assert.equal(r4.totalHits, 1);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
  }
});
