import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';
import {
  connectDB,
  getMongoMaxTimeMs,
  getMongoTimeouts,
  isMongoCircuitOpen,
  resetMongoCircuit
} from '../config/db.js';
import { CircuitBreaker, withTimeout } from '../services/resilience.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
process.env.OTP_SECRET = crypto.randomBytes(24).toString('hex');
process.env.MONGO_URI = 'mongodb://127.0.0.1:27999/unreachable_test?directConnection=true';
process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS = '1200';
process.env.MONGO_CONNECT_TIMEOUT_MS = '1200';

const { default: app } = await import('../api/server.js');

test('getMongoTimeouts applies fast safe defaults and clamps env bounds', () => {
  const prevSel = process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS;
  const prevSock = process.env.MONGO_SOCKET_TIMEOUT_MS;
  const prevConn = process.env.MONGO_CONNECT_TIMEOUT_MS;
  const prevMax = process.env.MONGO_MAX_TIME_MS;
  try {
    delete process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS;
    delete process.env.MONGO_SOCKET_TIMEOUT_MS;
    delete process.env.MONGO_CONNECT_TIMEOUT_MS;
    delete process.env.MONGO_MAX_TIME_MS;
    assert.deepEqual(getMongoTimeouts(), {
      serverSelectionTimeoutMS: 4000,
      socketTimeoutMS: 10000,
      connectTimeoutMS: 4000,
      maxTimeMS: 5000
    });
    assert.equal(getMongoMaxTimeMs(), 5000);

    process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS = '50';
    process.env.MONGO_MAX_TIME_MS = '999999';
    const clamped = getMongoTimeouts();
    assert.equal(clamped.serverSelectionTimeoutMS, 1000);
    assert.equal(clamped.maxTimeMS, 30000);
  } finally {
    if (prevSel === undefined) delete process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS;
    else process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS = prevSel;
    if (prevSock === undefined) delete process.env.MONGO_SOCKET_TIMEOUT_MS;
    else process.env.MONGO_SOCKET_TIMEOUT_MS = prevSock;
    if (prevConn === undefined) delete process.env.MONGO_CONNECT_TIMEOUT_MS;
    else process.env.MONGO_CONNECT_TIMEOUT_MS = prevConn;
    if (prevMax === undefined) delete process.env.MONGO_MAX_TIME_MS;
    else process.env.MONGO_MAX_TIME_MS = prevMax;
  }
});

test('/api/ready returns 503 with Retry-After within 3s when Mongo is unreachable', async () => {
  resetMongoCircuit();
  const t0 = Date.now();
  const res = await request(app).get('/api/ready');
  const elapsedMs = Date.now() - t0;
  assert.equal(res.status, 503);
  assert.equal(res.headers['retry-after'], '5');
  assert.equal(res.body.ready, false);
  assert.ok(elapsedMs < 3000, `Expected /api/ready < 3000ms, got ${elapsedMs}ms`);
});

test('mongoBreaker opens after 3 failures and dbGuard fails fast with 503 + Retry-After', async () => {
  resetMongoCircuit();
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(() => connectDB());
  }
  assert.equal(isMongoCircuitOpen(), true);

  const t0 = Date.now();
  const res = await request(app).post('/api/auth/login').send({ email: 'a@b.com', password: 'x' });
  const elapsedMs = Date.now() - t0;
  assert.equal(res.status, 503);
  assert.equal(res.headers['retry-after'], '5');
  assert.ok(elapsedMs < 250, `Expected fast fail < 250ms, got ${elapsedMs}ms`);

  const health = await request(app).get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'degraded');

  resetMongoCircuit();
  assert.equal(isMongoCircuitOpen(), false);
});

test('external resilience helpers bound slow ops and open breaker cleanly', async () => {
  await assert.rejects(
    () => withTimeout(() => new Promise((r) => setTimeout(r, 200)), 30, 'slow-mongo'),
    /timed out after 30ms/
  );
  const breaker = new CircuitBreaker({ name: 'chaos', failureThreshold: 2, cooldownMs: 5000 });
  await assert.rejects(() => breaker.exec(async () => { throw new Error('boom'); }));
  await assert.rejects(() => breaker.exec(async () => { throw new Error('boom'); }));
  await assert.rejects(
    () => breaker.exec(async () => 'ok'),
    /Circuit breaker "chaos" is OPEN/
  );
});
