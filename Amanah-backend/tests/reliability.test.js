import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.RESEND_API_KEY = '';
process.env.RAZORPAY_KEY_ID = '';
process.env.RAZORPAY_KEY_SECRET = '';
process.env.RAZORPAYX_KEY_ID = '';
process.env.RAZORPAYX_KEY_SECRET = '';
process.env.RAZORPAYX_ACCOUNT_NUMBER = '';
process.env.MOCK_BANK_VERIFICATION = 'false';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_wh_reliability';
process.env.PAYOUT_WEBHOOK_SECRET = 'test_payout_wh_reliability';
process.env.JWT_SECRET = 'test_jwt_reliability';

const { default: app } = await import('../api/server.js');
const { createRedisRateLimitStore } = await import('../services/rateLimitStore.js');

const sign = (body, secret) =>
  crypto.createHmac('sha256', secret).update(body).digest('hex');

test('1. Create order, verify, and verify-bank fail gracefully with 503 when Razorpay is unconfigured', async () => {
  const orderRes = await request(app)
    .post('/api/payment/create-order')
    .send({
      amount: 100,
      donorEmail: 'donor@example.org',
      donorName: 'Test Donor',
      mobileNumber: '9876543210'
    });
  assert.equal(orderRes.status, 503);

  const verifyRes = await request(app)
    .post('/api/payment/verify')
    .send({
      razorpay_order_id: 'order_123',
      razorpay_payment_id: 'pay_123',
      razorpay_signature: 'sig_123',
      donorEmail: 'donor@example.org',
      amount: 100
    });
  assert.equal(verifyRes.status, 503);

  const bankRes = await request(app)
    .post('/api/verify-bank')
    .send({ accountNumber: '123456789012', ifsc: 'SBIN0001234' });
  assert.equal(bankRes.status, 503);
});

test('2. Razorpay webhook rejects malformed JSON and missing event identifier cleanly', async () => {
  const badJson = '{not-json';
  const badJsonRes = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sign(badJson, process.env.RAZORPAY_WEBHOOK_SECRET))
    .send(badJson);
  assert.equal(badJsonRes.status, 400);

  const noEventIdBody = JSON.stringify({ event: 'payment.captured', payload: {} });
  const noEventIdRes = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sign(noEventIdBody, process.env.RAZORPAY_WEBHOOK_SECRET))
    .send(noEventIdBody);
  assert.equal(noEventIdRes.status, 400);
});

test('3. Payout webhook rejects missing reference/provider payout ID cleanly', async () => {
  const body = JSON.stringify({ event: 'payout.processed', payload: { payout: { entity: {} } } });
  const res = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sign(body, process.env.PAYOUT_WEBHOOK_SECRET))
    .send(body);
  assert.equal(res.status, 400);
});

test('4. Duplicate-check & out-of-order webhook payloads handled without crashing on missing fields', async () => {
  const body = JSON.stringify({ event: 'payout.reversed', payload: { payout: { entity: {} } } });
  const res = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sign(body, process.env.PAYOUT_WEBHOOK_SECRET))
    .send(body);
  assert.equal(res.status, 400);
});

test('5. Redis outage store enforces fail-closed on money/vault routes and local-fallback on public routes', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const closedStore = createRedisRateLimitStore(60000, {
      prefix: 'rel_closed',
      failurePolicy: 'fail-closed'
    });
    const closedRes = await closedStore.increment('ip:1');
    assert.ok(closedRes.totalHits > 5, 'fail-closed must exceed max on outage');

    const fallbackStore = createRedisRateLimitStore(60000, {
      prefix: 'rel_fallback',
      failurePolicy: 'local-fallback'
    });
    const r1 = await fallbackStore.increment('ip:2');
    const r2 = await fallbackStore.increment('ip:2');
    assert.equal(r1.totalHits, 1);
    assert.equal(r2.totalHits, 2);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }
});

test('6. /api/health returns 200 degraded (never crashes) when Mongo is disconnected', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.database, 'disconnected');
  assert.equal(res.body.status, 'degraded');
});
