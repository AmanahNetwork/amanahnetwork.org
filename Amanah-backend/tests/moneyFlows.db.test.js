import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const JWT_SECRET = 'test-money-flows-jwt-secret-32chars!';
const RAZORPAY_WH_SECRET = 'test_rzp_wh_secret_987654';
const PAYOUT_WH_SECRET = 'test_payout_wh_secret_987654';
const TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';
const ORIGIN = 'http://localhost:5173';
const CSRF = 'c'.repeat(64);

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = JWT_SECRET;
process.env.OTP_SECRET = 'test-money-flows-otp-secret-32chars!';
process.env.RAZORPAY_WEBHOOK_SECRET = RAZORPAY_WH_SECRET;
process.env.PAYOUT_WEBHOOK_SECRET = PAYOUT_WH_SECRET;
process.env.MOCK_BANK_VERIFICATION = 'true';
process.env.SECRET_TRANSFER_PATH = TRANSFER_PATH;
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.RESEND_API_KEY = '';

let replSet;
let app;
let AuthorizedAgent;
let Donation;
let Ledger;
let TreasuryReserve;
let TransferAid;
let WebhookEvent;
let adminCookies;
let agentCookies;

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGO_URI = replSet.getUri('money_flows_db');

  ({ default: app } = await import('../api/server.js'));
  const { connectDB } = await import('../config/db.js');
  ({ default: AuthorizedAgent } = await import('../models/AuthorizedAgent.js'));
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  ({ default: TransferAid } = await import('../models/TransferAid.js'));
  ({ default: WebhookEvent } = await import('../models/WebhookEvent.js'));

  await connectDB();
  for (const model of Object.values(mongoose.models)) {
    await model.createIndexes();
  }
  await WebhookEvent.createIndexes();

  const admin = await AuthorizedAgent.create({
    name: 'Money Admin',
    email: 'moneyadmin@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: ['TRANSFER']
  });
  const agent = await AuthorizedAgent.create({
    name: 'Field Agent',
    email: 'fieldagent@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: ['TRANSFER']
  });

  const adminToken = jwt.sign(
    { id: admin._id, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', tv: 0 },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const stepUp = jwt.sign(
    { sub: String(admin._id), purpose: 'vault_step_up', authMethod: 'totp' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  adminCookies = `token=${adminToken}; stepUpToken=${stepUp}; csrf_token=${CSRF}`;

  const agentToken = jwt.sign({ id: agent._id, role: 'AGENT', tv: 0 }, JWT_SECRET, {
    expiresIn: '1h'
  });
  agentCookies = `token=${agentToken}; csrf_token=${CSRF}`;
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('1. Razorpay payment.captured webhook credits once and deduplicates retries', async () => {
  const raw = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_wh_001',
          order_id: 'order_wh_001',
          amount: 250000, // 2500 INR
          currency: 'INR',
          email: 'donor1@example.org',
          notes: { donorName: 'Donor One', projectTitle: 'Relief' }
        }
      }
    }
  });
  const sig = sign(raw, RAZORPAY_WH_SECRET);

  const first = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sig)
    .set('x-razorpay-event-id', 'evt_cap_001')
    .send(raw);
  assert.equal(first.status, 200);

  // Duplicate webhook retry must return 200 without double-crediting
  const dup = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sig)
    .set('x-razorpay-event-id', 'evt_cap_001')
    .send(raw);
  assert.equal(dup.status, 200);
  assert.equal(dup.body.duplicate, true);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 2500);
  assert.equal(reserve.balanceMinor, 250000);
  assert.equal(
    await Ledger.countDocuments({ actionType: 'RECEIVED', transactionId: 'pay_wh_001' }),
    1
  );
  assert.equal(await Donation.countDocuments({ paymentId: 'pay_wh_001' }), 1);
});

test('2. Out-of-order refund > reserve returns 409 and never makes balance negative', async () => {
  const raw = JSON.stringify({
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: 'rfnd_ooo_001', payment_id: 'pay_future_999', amount: 900000 } }
    }
  });
  const sig = sign(raw, RAZORPAY_WH_SECRET);

  const res = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sig)
    .set('x-razorpay-event-id', 'evt_rfnd_ooo_001')
    .send(raw);
  assert.equal(res.status, 409);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 2500);
});

test('3. Valid refund debits reserve once and ignores duplicate refund webhook', async () => {
  const raw = JSON.stringify({
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: 'rfnd_ok_001', payment_id: 'pay_wh_001', amount: 50000 } }
    }
  });
  const sig = sign(raw, RAZORPAY_WH_SECRET);

  const r1 = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sig)
    .set('x-razorpay-event-id', 'evt_rfnd_ok_001')
    .send(raw);
  assert.equal(r1.status, 200);

  const r2 = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sig)
    .set('x-razorpay-event-id', 'evt_rfnd_ok_002') // new event ID, same refund ID
    .send(raw);
  assert.equal(r2.status, 200);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 2000);
  assert.equal(
    await Ledger.countDocuments({ actionType: 'SPENT', transactionId: 'rfnd_ok_001' }),
    1
  );
});

test('4. Aid transfer debits atomically, masks account number, replays idempotently, and blocks overspend', async () => {
  const payload = {
    transferData: {
      orgName: 'Hope Clinic',
      address: '10 Care Lane',
      ciaNumber: 'CIA-10',
      email: 'clinic@example.org',
      accountNumber: '123456789012',
      ifscCode: 'SBIN0001234',
      amount: 1200
    }
  };

  const t1 = await request(app)
    .post(TRANSFER_PATH)
    .set('Origin', ORIGIN)
    .set('Cookie', agentCookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'idem-transfer-ok-001')
    .send(payload);
  assert.equal(t1.status, 200);
  assert.equal(t1.body.remainingBalance, 800);
  assert.ok(!String(t1.body.accountNumber).includes('123456789012'));

  const storedTransfer = await TransferAid.findById(t1.body.transactionId).lean();
  assert.ok(
    storedTransfer.accountNumber.startsWith('enc:v1:'),
    'accountNumber must be AES-256-GCM encrypted at rest'
  );
  assert.ok(
    !storedTransfer.accountNumber.includes('123456789012'),
    'plaintext accountNumber must not appear in MongoDB'
  );
  assert.equal(storedTransfer.accountNumberLast4, '9012');

  // Replay with same Idempotency-Key returns same settled result without debiting again
  const tReplay = await request(app)
    .post(TRANSFER_PATH)
    .set('Origin', ORIGIN)
    .set('Cookie', agentCookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'idem-transfer-ok-001')
    .send(payload);
  assert.equal(tReplay.status, 200);
  assert.equal(tReplay.body.transactionId, t1.body.transactionId);

  // Overspend is blocked cleanly with 409
  const overspend = await request(app)
    .post(TRANSFER_PATH)
    .set('Origin', ORIGIN)
    .set('Cookie', agentCookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'idem-transfer-over-002')
    .send({ transferData: { ...payload.transferData, amount: 900 } });
  assert.equal(overspend.status, 409);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 800);
});

test('5. Payout failed webhook refunds reserve exactly once', async () => {
  const pendingTransfer = await TransferAid.create({
    orgName: 'Failed Payout Org',
    address: '2 Lane',
    ciaNumber: 'CIA-2',
    email: 'fail@example.org',
    amount: 300,
    accountNumber: '111122223333',
    ifscCode: 'HDFC0001234',
    idempotencyKey: 'idem-payout-fail-1',
    status: 'INITIATED',
    providerPayoutId: 'pout_fail_001',
    senderEmail: 'admin@example.org'
  });

  const raw = JSON.stringify({
    event: 'payout.failed',
    payload: {
      payout: {
        entity: {
          id: 'pout_fail_001',
          reference_id: String(pendingTransfer._id),
          failure_reason: 'BANK_DOWN'
        }
      }
    }
  });
  const sig = sign(raw, PAYOUT_WH_SECRET);

  const r1 = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sig)
    .set('x-payout-event-id', 'evt_pout_fail_1')
    .send(raw);
  assert.equal(r1.status, 200);
  assert.equal(r1.body.refunded, true);

  const r2 = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sig)
    .set('x-payout-event-id', 'evt_pout_fail_2')
    .send(raw);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.idempotent, true);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 1100);
});

test('6. AidRequest workflow enforces full lifecycle, role permissions, invalid jump 409, and idempotency', async () => {
  const created = await request(app).post('/api/disbursements/request').send({
    beneficiaryEmail: 'school2@example.org',
    projectTitle: 'Winter Coats',
    amountRequested: 5000,
    justificationQuery: 'Coats for 20 students.'
  });
  assert.equal(created.status, 201);
  const id = created.body.requestId;

  // Invalid jump PENDING -> DISBURSED blocked
  const badJump = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', adminCookies)
    .set('X-CSRF-Token', CSRF)
    .send({ toStatus: 'DISBURSED' });
  assert.equal(badJump.status, 409);

  // AGENT can move PENDING -> UNDER_REVIEW
  const review = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', agentCookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'tr-rev-1')
    .send({ toStatus: 'UNDER_REVIEW', note: 'Docs checked' });
  assert.equal(review.status, 200);

  // Replay returns idempotent true
  const replay = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', agentCookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'tr-rev-1')
    .send({ toStatus: 'UNDER_REVIEW' });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotent, true);

  // AGENT cannot APPROVE (403)
  const agentApprove = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', agentCookies)
    .set('X-CSRF-Token', CSRF)
    .send({ toStatus: 'APPROVED' });
  assert.equal(agentApprove.status, 403);

  // ADMIN approves & disburses
  const approved = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', adminCookies)
    .set('X-CSRF-Token', CSRF)
    .send({ toStatus: 'APPROVED' });
  assert.equal(approved.status, 200);

  const disbursed = await request(app)
    .post(`/api/admin/disbursements/requests/${id}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', adminCookies)
    .set('X-CSRF-Token', CSRF)
    .send({ toStatus: 'DISBURSED' });
  assert.equal(disbursed.status, 200);
});

test('7. Privacy consent logging and rights request admin workflow succeed on real DB', async () => {
  const consent = await request(app)
    .post('/api/privacy/consent')
    .send({ subjectId: 'browser-123', analytics: true, functional: true, action: 'GRANTED' });
  assert.equal(consent.status, 201);

  const reqCreated = await request(app)
    .post('/api/privacy/request')
    .send({ email: 'citizen@example.org', requestType: 'ACCESS', details: 'Copy of records' });
  assert.equal(reqCreated.status, 201);
  assert.ok(reqCreated.body.dueAt, 'PrivacyRequest must return SLA dueAt timestamp');

  const list = await request(app).get('/api/admin/privacy/requests').set('Cookie', adminCookies);
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.sla.overdueCount, 0);

  const patched = await request(app)
    .patch(`/api/admin/privacy/requests/${reqCreated.body.requestId}`)
    .set('Origin', ORIGIN)
    .set('Cookie', adminCookies)
    .set('X-CSRF-Token', CSRF)
    .send({ status: 'COMPLETED', resolutionNote: 'Sent archive' });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.status, 'COMPLETED');
});
