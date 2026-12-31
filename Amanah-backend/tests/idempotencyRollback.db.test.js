import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
process.env.OTP_SECRET = crypto.randomBytes(24).toString('hex');
process.env.RAZORPAY_STUB_MODE = 'true';
process.env.REQUIRE_VERIFIED_DONOR_TOKEN = 'true';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.RESEND_API_KEY = '';

let replSet;
let app;
let Donation;
let OtpVerification;
let TransferAid;
let TreasuryReserve;
let issueDonorVerificationToken;
let handleTransferError;
let applyPayoutWebhookTx;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.MONGO_URI = replSet.getUri('idem_rollback_db');
  await mongoose.connect(process.env.MONGO_URI);
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: OtpVerification } = await import('../models/OtpVerification.js'));
  ({ default: TransferAid } = await import('../models/TransferAid.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  ({ issueDonorVerificationToken } = await import('../services/donorVerificationService.js'));
  ({ handleTransferError } = await import('../services/transferHelpers.js'));
  ({ applyPayoutWebhookTx } = await import('../services/payoutWebhookHelpers.js'));
  ({ default: app } = await import('../api/server.js'));
  await Promise.all([
    Donation.syncIndexes(),
    OtpVerification.syncIndexes(),
    TransferAid.syncIndexes(),
    TreasuryReserve.syncIndexes()
  ]);
});

beforeEach(async () => {
  await Promise.all([
    Donation.deleteMany({}),
    OtpVerification.deleteMany({}),
    TransferAid.deleteMany({}),
    TreasuryReserve.deleteMany({}),
    mongoose.connection.collection('webhookevents').deleteMany({})
  ]);
  await TreasuryReserve.create({ _id: 'MAIN_INR', balance: 1000, balanceMinor: 100000 });
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  if (replSet) await replSet.stop().catch(() => {});
});

test('create-order replays same order on Idempotency-Key retry and blocks mismatch with 409', async () => {
  const { token } = await issueDonorVerificationToken('donor@example.org');
  const key = 'idem-donor-retry-001';
  const payload = {
    amount: 500,
    donorEmail: 'donor@example.org',
    donorName: 'Test Donor',
    mobileNumber: '9876543210',
    projectTitle: 'Relief',
    donorVerificationToken: token
  };

  const first = await request(app)
    .post('/api/payment/create-order')
    .set('Idempotency-Key', key)
    .send(payload);
  assert.equal(first.status, 200);
  assert.ok(String(first.body.id).startsWith('order_stub_'));

  // Retry with the exact same key (even though single-use token is already consumed)
  const retry = await request(app)
    .post('/api/payment/create-order')
    .set('Idempotency-Key', key)
    .send(payload);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.id, first.body.id);
  assert.equal(retry.body.replayed, true);
  assert.equal(await Donation.countDocuments({}), 1);

  // Reusing same key for a different amount must return 409
  const badAmount = await request(app)
    .post('/api/payment/create-order')
    .set('Idempotency-Key', key)
    .send({ ...payload, amount: 900 });
  assert.equal(badAmount.status, 409);

  // Reusing same key for a different donor email must return 409
  const badEmail = await request(app)
    .post('/api/payment/create-order')
    .set('Idempotency-Key', key)
    .send({ ...payload, donorEmail: 'other@example.org' });
  assert.equal(badEmail.status, 409);
});

test('handleTransferError refunds INITIATED transfer exactly once on definitive failure', async () => {
  const transfer = await TransferAid.create({
    orgName: 'Clinic',
    address: '1 Rd',
    ciaNumber: 'CIA-1',
    email: 'clinic@example.org',
    amount: 400,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    idempotencyKey: 'idem-refund-once-1',
    status: 'INITIATED',
    senderEmail: 'admin@example.org'
  });
  const org = { reserveId: 'MAIN_INR' };
  const err = Object.assign(new Error('BANK_REJECTED'), { isDefinitiveFailure: true });

  const r1 = await handleTransferError({ error: err, session: null, transferDoc: transfer, org, amount: 400 });
  assert.equal(r1.status, 502);
  assert.equal(r1.body.refunded, true);

  const r2 = await handleTransferError({ error: err, session: null, transferDoc: transfer, org, amount: 400 });
  assert.equal(r2.status, 502);
  assert.equal(r2.body.refunded, false);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 1400);
  assert.equal(reserve.balanceMinor, 140000);
});

test('handleTransferError does NOT refund PENDING transfer that never debited reserve', async () => {
  const transfer = await TransferAid.create({
    orgName: 'Clinic',
    address: '1 Rd',
    ciaNumber: 'CIA-2',
    email: 'clinic@example.org',
    amount: 400,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    idempotencyKey: 'idem-pending-no-refund-1',
    status: 'PENDING',
    senderEmail: 'admin@example.org'
  });
  const org = { reserveId: 'MAIN_INR' };
  const err = Object.assign(new Error('PRE_DEBIT_FAIL'), { isDefinitiveFailure: true });

  const res = await handleTransferError({ error: err, session: null, transferDoc: transfer, org, amount: 400 });
  assert.equal(res.status, 502);
  assert.equal(res.body.refunded, false);

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 1000);
  assert.equal(reserve.balanceMinor, 100000);
});

test('payout.failed webhook does NOT refund PENDING transfer that never debited reserve', async () => {
  const transfer = await TransferAid.create({
    orgName: 'Clinic',
    address: '1 Rd',
    ciaNumber: 'CIA-3',
    email: 'clinic@example.org',
    amount: 300,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    idempotencyKey: 'idem-wh-pending-1',
    status: 'PENDING',
    providerPayoutId: 'pout_pend_1',
    senderEmail: 'admin@example.org'
  });

  const session = await mongoose.startSession();
  try {
    let outcome;
    await session.withTransaction(async () => {
      outcome = await applyPayoutWebhookTx({
        eventId: 'evt_pout_pend_1',
        event: 'payout.failed',
        lookup: { _id: transfer._id },
        providerPayoutId: 'pout_pend_1',
        failureReason: 'BANK_DOWN',
        isSettled: false,
        session
      });
    });
    assert.equal(outcome.status, 'FAILED');
    assert.equal(outcome.refunded, false);
  } finally {
    await session.endSession();
  }

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 1000);
  assert.equal(reserve.balanceMinor, 100000);
});
