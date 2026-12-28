import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { getRazorpayClient } from '../services/paymentService.js';
import { buildLedgerEmailPayload } from '../services/adminReportService.js';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.JWT_SECRET = 'test_jwt_real_world_fixes_12345';

const { default: app } = await import('../api/server.js');

test('getRazorpayClient caches instance per key pair and invalidates on change', () => {
  const origId = process.env.RAZORPAY_KEY_ID;
  const origSecret = process.env.RAZORPAY_KEY_SECRET;
  try {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_cache_a';
    process.env.RAZORPAY_KEY_SECRET = 'secret_a';
    const first = getRazorpayClient();
    const second = getRazorpayClient();
    assert.ok(first);
    assert.equal(first, second);

    process.env.RAZORPAY_KEY_ID = 'rzp_test_cache_b';
    const rotated = getRazorpayClient();
    assert.ok(rotated);
    assert.notEqual(rotated, first);

    process.env.RAZORPAY_KEY_ID = '';
    assert.equal(getRazorpayClient(), null);
  } finally {
    process.env.RAZORPAY_KEY_ID = origId;
    process.env.RAZORPAY_KEY_SECRET = origSecret;
  }
});

test('buildLedgerEmailPayload includes explicit truncation warning when totalCount exceeds rows', () => {
  const entries = [
    {
      timestamp: new Date('2026-12-28T10:00:00Z'),
      actionType: 'RECEIVED',
      target: 'Donor A',
      amount: 500,
      transactionId: 'pay_1'
    }
  ];

  const truncated = buildLedgerEmailPayload({
    ledgerEntries: entries,
    totalReceived: 12000,
    totalSpent: 2000,
    totalCount: 750
  });
  assert.match(truncated.html, /Partial Table Notice/);
  assert.match(truncated.html, /750/);
  assert.match(truncated.text, /truncated to latest 1 of 750/i);

  const complete = buildLedgerEmailPayload({
    ledgerEntries: entries,
    totalReceived: 500,
    totalSpent: 0,
    totalCount: 1
  });
  assert.doesNotMatch(complete.html, /Partial Table Notice/);
  assert.doesNotMatch(complete.text, /truncated/i);
});

test('POST /api/payment/verify rejects invalid payloads through Zod verifyPaymentSchema', async () => {
  const res = await request(app).post('/api/payment/verify').send({
    razorpay_order_id: 'order_123',
    razorpay_payment_id: 'pay_123',
    razorpay_signature: 'sig_123',
    donorEmail: 'not-an-email'
  });
  assert.equal(res.status, 400);
});
