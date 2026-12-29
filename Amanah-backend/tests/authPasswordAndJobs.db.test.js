import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet;
let app;
let AidRequest;
let AuthorizedAgent;
let DeadLetterJob;
let Donation;
let Ledger;
let OtpVerification;
let ReconciliationRun;
let TreasuryReserve;
let authPasswordService;
let verifyAuditChain;
let computeAuditEntryHash;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replSet.getUri();
  process.env.UPSTASH_REDIS_REST_URL = '';
  process.env.UPSTASH_REDIS_REST_TOKEN = '';
  process.env.RESEND_API_KEY = '';
  process.env.RAZORPAY_KEY_ID = '';
  process.env.RAZORPAY_KEY_SECRET = '';
  process.env.JWT_SECRET = 'test_jwt_wave2_secret_1234567890';
  process.env.OTP_SECRET = 'test_otp_wave2_secret_1234567890';
  process.env.MFA_ENCRYPTION_KEY = 'test_mfa_wave2_secret_1234567890';
  process.env.CRON_JOB_SECRET = 'test_cron_wave2_secret_1234567890';

  ({ default: app } = await import('../api/server.js'));
  ({ default: AidRequest } = await import('../models/AidRequest.js'));
  ({ default: AuthorizedAgent } = await import('../models/AuthorizedAgent.js'));
  ({ default: DeadLetterJob } = await import('../models/DeadLetterJob.js'));
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  ({ default: OtpVerification } = await import('../models/OtpVerification.js'));
  ({ default: ReconciliationRun } = await import('../models/ReconciliationRun.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  authPasswordService = await import('../services/authPasswordService.js');
  ({ verifyAuditChain, computeAuditEntryHash } = await import('../utils/verifyAuditChain.js'));

  await mongoose.connect(process.env.MONGO_URI);
});

beforeEach(async () => {
  await Promise.all([
    AidRequest.deleteMany({}),
    AuthorizedAgent.deleteMany({}),
    DeadLetterJob.deleteMany({}),
    Donation.deleteMany({}),
    Ledger.deleteMany({}),
    OtpVerification.deleteMany({}),
    ReconciliationRun.deleteMany({}),
    TreasuryReserve.deleteMany({})
  ]);
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('authPasswordService handles lockout, reset token issuance, MFA check, and password reset', async () => {
  assert.equal(authPasswordService.getRemainingLockMinutes(Date.now() - 1000), 0);
  assert.ok(authPasswordService.getRemainingLockMinutes(Date.now() + 90_000) >= 2);

  const origJwt = process.env.JWT_SECRET;
  process.env.JWT_SECRET = '';
  assert.throws(() => authPasswordService.hashResetToken('abc'), /JWT_SECRET missing/);
  process.env.JWT_SECRET = origJwt;

  const agent = await AuthorizedAgent.create({
    name: 'Reset Agent',
    email: 'reset@example.org',
    password: 'OldStrongPassword!1',
    role: 'AGENT',
    status: 'VERIFIED'
  });

  for (let i = 0; i < 5; i += 1) {
    await authPasswordService.handleFailedLogin(agent);
  }
  assert.ok(agent.lockUntil);
  await authPasswordService.clearLoginLock(agent);
  assert.equal(agent.failedLoginAttempts, 0);
  assert.equal(agent.lockUntil, null);

  await authPasswordService.issuePasswordResetToken(agent, 'reset@example.org');
  const otpDoc = await OtpVerification.findOne({ email: 'reset:agent:reset@example.org' });
  assert.ok(otpDoc);

  const badRes = await authPasswordService.verifyAndApplyPasswordReset({
    token: 'deadbeef'.repeat(8),
    newPassword: 'NewStrongPassword!9'
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.status, 400);

  const rawToken = crypto.randomBytes(32).toString('hex');
  otpDoc.otpHash = authPasswordService.hashResetToken(rawToken);
  await otpDoc.save();

  agent.totpEnabled = true;
  await agent.save();
  const missingTotp = await authPasswordService.verifyAndApplyPasswordReset({
    token: rawToken,
    newPassword: 'NewStrongPassword!9',
    totpCode: ''
  });
  assert.equal(missingTotp.ok, false);
  assert.equal(missingTotp.status, 403);

  agent.totpEnabled = false;
  await agent.save();
  const okRes = await authPasswordService.verifyAndApplyPasswordReset({
    token: rawToken,
    newPassword: 'NewStrongPassword!9'
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.account.tokenVersion, 1);
  assert.equal(await OtpVerification.findOne({ email: 'reset:agent:reset@example.org' }), null);
});

test('POST /api/jobs/reconcile persists reconciliation run and flags reserve drift', async () => {
  await TreasuryReserve.create({ _id: 'MAIN_INR', balance: 500, balanceMinor: 50000 });
  await Ledger.create({
    actionType: 'RECEIVED',
    target: 'Donor Drift',
    amount: 700,
    amountMinor: 70000,
    transactionId: 'pay_drift_1',
    timestamp: new Date()
  });

  const res = await request(app)
    .post('/api/jobs/reconcile')
    .set('x-job-secret', process.env.CRON_JOB_SECRET)
    .send({ lookbackHours: 24 });
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, false);
  assert.ok(res.body.runId);
  assert.ok(res.body.discrepancies.some((d) => d.type === 'RESERVE_DRIFT'));
  assert.equal(await ReconciliationRun.countDocuments(), 1);
});

test('POST /api/jobs/sla-escalate escalates only overdue requests idempotently', async () => {
  const overdueAt = new Date(Date.now() - 72 * 60 * 60 * 1000);
  await AidRequest.create({
    beneficiaryEmail: 'old@example.org',
    projectTitle: 'Overdue Aid',
    amountRequested: 1500,
    justificationQuery: 'Needs urgent help.',
    status: 'PENDING',
    statusChangedAt: overdueAt
  });
  await AidRequest.create({
    beneficiaryEmail: 'fresh@example.org',
    projectTitle: 'Fresh Aid',
    amountRequested: 1500,
    justificationQuery: 'Submitted just now.',
    status: 'PENDING',
    statusChangedAt: new Date()
  });

  const first = await request(app)
    .post('/api/jobs/sla-escalate')
    .set('Authorization', `Bearer ${process.env.CRON_JOB_SECRET}`)
    .send({});
  assert.equal(first.status, 200);
  assert.equal(first.body.escalatedCount, 1);

  const second = await request(app)
    .post('/api/jobs/sla-escalate')
    .set('x-job-secret', process.env.CRON_JOB_SECRET)
    .send({});
  assert.equal(second.status, 200);
  assert.equal(second.body.escalatedCount, 0);
});

test('verifyAuditChain detects missing sequence gaps, bad previousHash, and tampered hash', () => {
  const e1 = {
    seq: 1,
    previousHash: 'GENESIS',
    timestamp: '2026-12-01T00:00:00.000Z',
    action: 'TEST',
    status: 'SUCCESS'
  };
  e1.entryHash = computeAuditEntryHash(e1);
  const e3 = {
    seq: 3,
    previousHash: e1.entryHash,
    timestamp: '2026-12-01T00:01:00.000Z',
    action: 'TEST',
    status: 'SUCCESS'
  };
  e3.entryHash = computeAuditEntryHash(e3);

  const gapFail = verifyAuditChain([e1, e3], { allowSequenceGaps: false });
  assert.equal(gapFail.valid, false);
  const gapOk = verifyAuditChain([e1, e3], { allowSequenceGaps: true });
  assert.equal(gapOk.valid, true);

  const badPrev = verifyAuditChain([e1, { ...e3, previousHash: 'bad' }], {
    allowSequenceGaps: true
  });
  assert.equal(badPrev.valid, false);

  const badHash = verifyAuditChain([e1, { ...e3, entryHash: 'tampered' }], {
    allowSequenceGaps: true
  });
  assert.equal(badHash.valid, false);
});
