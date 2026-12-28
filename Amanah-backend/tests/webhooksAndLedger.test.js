import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.RESEND_API_KEY = '';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_integration';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_wh_secret';
process.env.PAYOUT_WEBHOOK_SECRET = 'test_payout_wh_secret';

const { default: app } = await import('../api/server.js');
const { verifyAuditChain, computeAuditEntryHash, GENESIS_HASH } =
  await import('../utils/verifyAuditChain.js');
const { createLedgerEntry } = await import('../services/ledgerService.js');

test('1. Razorpay webhook rejects missing or invalid HMAC signature', async () => {
  const missing = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ event: 'payment.captured' }));
  assert.equal(missing.status, 400);

  const badSig = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', 'deadbeef')
    .send(JSON.stringify({ event: 'payment.captured' }));
  assert.equal(badSig.status, 401);
});

test('2. Payout webhook rejects missing or invalid HMAC signature', async () => {
  const missing = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ event: 'payout.processed' }));
  assert.equal(missing.status, 400);

  const body = JSON.stringify({
    event: 'payout.processed',
    payload: { payout: { entity: { id: 'pout_1' } } }
  });
  const badSig = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', 'invalid_hmac')
    .send(body);
  assert.equal(badSig.status, 401);
});

test('3. Payout webhook ignores unrelated events when signature is valid', async () => {
  const body = JSON.stringify({ event: 'contact.created' });
  const sig = crypto
    .createHmac('sha256', process.env.PAYOUT_WEBHOOK_SECRET)
    .update(body)
    .digest('hex');

  const res = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sig)
    .send(body);
  assert.equal(res.status, 200);
  assert.equal(res.body.ignored, true);
});

test('4. createLedgerEntry rejects missing or non-positive amounts', async () => {
  await assert.rejects(
    () => createLedgerEntry('RECEIVED', 'Donor', 0, 'tx_1'),
    /Missing or invalid/
  );
  await assert.rejects(
    () => createLedgerEntry('RECEIVED', 'Donor', -50, 'tx_2'),
    /Missing or invalid/
  );
  await assert.rejects(() => createLedgerEntry('', 'Donor', 50, 'tx_3'), /Missing or invalid/);
});

test('5. verifyAuditChain validates GENESIS linkage and detects tampering', () => {
  const ts1 = new Date('2026-12-01T10:00:00.000Z');
  const e1 = {
    seq: 1,
    action: 'DONATION_VERIFIED',
    actorId: 'donor_1',
    status: 'SUCCESS',
    timestamp: ts1,
    details: { amount: 500 },
    previousHash: GENESIS_HASH
  };
  e1.entryHash = computeAuditEntryHash(e1);

  const ts2 = new Date('2026-12-01T10:01:00.000Z');
  const e2 = {
    seq: 2,
    action: 'AID_TRANSFER',
    actorId: 'agent_1',
    status: 'SUCCESS',
    timestamp: ts2,
    details: { amount: 250 },
    previousHash: e1.entryHash
  };
  e2.entryHash = computeAuditEntryHash(e2);

  const validRes = verifyAuditChain([e1, e2]);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.checkedCount, 2);

  const tampered = [{ ...e1 }, { ...e2, details: { amount: 99999 } }];
  const invalidRes = verifyAuditChain(tampered);
  assert.equal(invalidRes.valid, false);
  assert.ok(invalidRes.errors.some((e) => e.code === 'ENTRY_HASH_MISMATCH'));
});

test('6. Reset password rejects malformed token and short password before DB lookup', async () => {
  const badToken = await request(app)
    .post('/api/auth/reset-password')
    .send({ token: 'short', newPassword: 'ValidPassword@123' });
  assert.equal(badToken.status, 400);

  const shortPwd = await request(app)
    .post('/api/auth/reset-password')
    .send({ token: 'a'.repeat(64), newPassword: 'short' });
  assert.equal(shortPwd.status, 400);
});

test('7. Removed POST /api/register returns 404', async () => {
  const res = await request(app).post('/api/register').send({
    firstName: 'Test',
    lastName: 'Donor',
    email: 'donor@example.com',
    password: 'weak'
  });
  assert.equal(res.status, 404);
});
