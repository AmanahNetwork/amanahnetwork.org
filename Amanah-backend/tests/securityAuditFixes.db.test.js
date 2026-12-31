import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
process.env.OTP_SECRET = crypto.randomBytes(24).toString('hex');
process.env.MFA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.RESEND_API_KEY = '';

let replSet;
let app;
let AuthorizedAgent;
let OtpVerification;
let TreasuryReserve;
let Donation;
let ConsentRecord;
let verifyAdminStepUp;
let consumeRecoveryCode;
let issueAgentRecoveryCodes;
let encryptTotpSecret;
let handleCapturedPaymentEvent;
let hashOtp;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.MONGO_URI = replSet.getUri('sec_audit_fixes_db');
  await mongoose.connect(process.env.MONGO_URI);
  ({ default: AuthorizedAgent } = await import('../models/AuthorizedAgent.js'));
  ({ default: OtpVerification } = await import('../models/OtpVerification.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: ConsentRecord } = await import('../models/ConsentRecord.js'));
  ({ verifyAdminStepUp, encryptTotpSecret } = await import('../services/mfaService.js'));
  ({ consumeRecoveryCode, issueAgentRecoveryCodes } = await import('../services/mfaRecoveryService.js'));
  ({ handleCapturedPaymentEvent } = await import('../services/webhookHelpers.js'));
  ({ hashOtp } = await import('../utils/security.js'));
  ({ default: app } = await import('../api/server.js'));
  await Promise.all([
    AuthorizedAgent.syncIndexes(),
    OtpVerification.syncIndexes(),
    TreasuryReserve.syncIndexes(),
    Donation.syncIndexes(),
    ConsentRecord.syncIndexes()
  ]);
});

beforeEach(async () => {
  await Promise.all([
    AuthorizedAgent.deleteMany({}),
    OtpVerification.deleteMany({}),
    TreasuryReserve.deleteMany({}),
    Donation.deleteMany({}),
    ConsentRecord.deleteMany({})
  ]);
  await TreasuryReserve.create({ _id: 'MAIN_INR', balance: 500, balanceMinor: 50000 });
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  if (replSet) await replSet.stop().catch(() => {});
});

test('unverified agent is rejected by both TOTP and recovery code MFA checks', async () => {
  const agent = await AuthorizedAgent.create({
    name: 'Pending Agent',
    email: 'pending@example.org',
    password: 'StrongPassword!123',
    isVerified: false,
    totpEnabled: true,
    totpSecretEncrypted: encryptTotpSecret('JBSWY3DPEHPK3PXP')
  });
  const issued = await issueAgentRecoveryCodes({ adminId: agent._id });
  assert.equal(issued.ok, true);

  const totpRes = await verifyAdminStepUp({ adminId: agent._id, totpCode: '123456' });
  assert.equal(totpRes.ok, false);
  assert.match(totpRes.reason, /not verified/i);

  const recRes = await consumeRecoveryCode({
    adminId: agent._id,
    recoveryCode: issued.recoveryCodes[0]
  });
  assert.equal(recRes.ok, false);
  assert.match(recRes.reason, /not verified/i);
});

test('verifyOtp consumes OTP atomically so replay cannot mint a second donor token', async () => {
  const email = 'donor@example.org';
  const otp = '654321';
  await OtpVerification.create({
    email,
    otpHash: hashOtp(email, otp),
    verified: false,
    attempts: 0,
    lastSentAt: new Date(),
    expiresAt: new Date(Date.now() + 5 * 60 * 1000)
  });

  const first = await request(app).post('/api/auth/verify-otp').send({ email, otp });
  assert.equal(first.status, 200);
  assert.equal(first.body.verified, true);
  assert.ok(first.body.donationVerificationToken);

  const replay = await request(app).post('/api/auth/verify-otp').send({ email, otp });
  assert.equal(replay.status, 400);
  assert.match(replay.body.error, /already used/i);
});

test('payment.captured webhook ignores mismatched currency without crediting reserve', async () => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await handleCapturedPaymentEvent(
        {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: 'pay_usd_001',
                order_id: 'order_usd_001',
                amount: 10000,
                currency: 'USD',
                email: 'intl@example.org'
              }
            }
          }
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }
  assert.equal(await Donation.countDocuments({ paymentId: 'pay_usd_001' }), 0);
  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 500);
});

test('privacy consent uses keyed HMAC subjectHash rather than unsalted SHA-256', async () => {
  const subjectId = 'browser-subject-999';
  const res = await request(app)
    .post('/api/privacy/consent')
    .send({ subjectId, analytics: true, functional: true, action: 'GRANTED' });
  assert.equal(res.status, 201);

  const saved = await ConsentRecord.findById(res.body.consentId).lean();
  const unsaltedSha = crypto.createHash('sha256').update(subjectId).digest('hex');
  assert.notEqual(saved.subjectHash, unsaltedSha);
  assert.equal(saved.subjectHash.length, 64);
});
