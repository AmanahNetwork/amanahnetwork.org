import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
  consumeDonorVerificationToken,
  isDonorTokenRequired,
  issueDonorVerificationToken
} from '../services/donorVerificationService.js';
import { decryptField, encryptField, rotateEncryptedField } from '../utils/fieldEncryption.js';
import { buildOrderReceipt, getPublicOrderStatus } from '../routes/paymentHelpers.js';

const CRON_SECRET = crypto.randomBytes(24).toString('hex');
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
process.env.OTP_SECRET = crypto.randomBytes(24).toString('hex');
process.env.CRON_JOB_SECRET = CRON_SECRET;
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';

let replSet;
let app;
let Donation;
let OtpVerification;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.MONGO_URI = replSet.getUri();
  await mongoose.connect(process.env.MONGO_URI);
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: OtpVerification } = await import('../models/OtpVerification.js'));
  ({ default: app } = await import('../api/server.js'));
  await Promise.all([Donation.syncIndexes(), OtpVerification.syncIndexes()]);
});

beforeEach(async () => {
  await Promise.all([Donation.deleteMany({}), OtpVerification.deleteMany({})]);
});

after(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

test('donor verification token is single-use, email-scoped, and blocks replay', async () => {
  const { token, expiresInSeconds } = await issueDonorVerificationToken('Donor@Example.org');
  assert.equal(expiresInSeconds, 600);

  const wrongEmail = await consumeDonorVerificationToken(token, 'other@example.org');
  assert.equal(wrongEmail.ok, false);

  const firstUse = await consumeDonorVerificationToken(token, 'donor@example.org');
  assert.equal(firstUse.ok, true);

  const replay = await consumeDonorVerificationToken(token, 'donor@example.org');
  assert.equal(replay.ok, false);
});

test('isDonorTokenRequired fails closed in production unless explicitly false', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevFlag = process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.VERCEL_ENV;
    delete process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
    assert.equal(isDonorTokenRequired(), true);

    process.env.REQUIRE_VERIFIED_DONOR_TOKEN = 'TRUE';
    assert.equal(isDonorTokenRequired(), true);

    process.env.REQUIRE_VERIFIED_DONOR_TOKEN = 'false';
    assert.equal(isDonorTokenRequired(), false);

    process.env.NODE_ENV = 'test';
    process.env.VERCEL_ENV = 'production';
    delete process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
    assert.equal(isDonorTokenRequired(), true);

    delete process.env.VERCEL_ENV;
    delete process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
    assert.equal(isDonorTokenRequired(), false);

    process.env.REQUIRE_VERIFIED_DONOR_TOKEN = 'true';
    assert.equal(isDonorTokenRequired(), true);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
    if (prevFlag === undefined) delete process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
    else process.env.REQUIRE_VERIFIED_DONOR_TOKEN = prevFlag;
  }
});

test('create-order blocks missing/invalid token when REQUIRE_VERIFIED_DONOR_TOKEN=true', async () => {
  const prev = process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
  process.env.REQUIRE_VERIFIED_DONOR_TOKEN = 'true';
  try {
    const res = await request(app).post('/api/payment/create-order').send({
      amount: 100,
      donorEmail: 'donor@example.org',
      donorName: 'Test Donor',
      mobileNumber: '9876543210'
    });
    assert.equal(res.status, 403);
  } finally {
    if (prev === undefined) delete process.env.REQUIRE_VERIFIED_DONOR_TOKEN;
    else process.env.REQUIRE_VERIFIED_DONOR_TOKEN = prev;
  }
});

test('buildOrderReceipt never falls back to Date.now() and hashes idempotency key', () => {
  const a = buildOrderReceipt('');
  const b = buildOrderReceipt('');
  assert.match(a, /^rcpt_[a-f0-9]{24}$/);
  assert.match(b, /^rcpt_[a-f0-9]{24}$/);
  assert.notEqual(a, b);
  assert.equal(buildOrderReceipt('idem-key-12345'), buildOrderReceipt('idem-key-12345'));
});

test('GET /api/payment/order-status returns non-PII status and prefers settled record', async () => {
  await Donation.create({
    donorEmail: 'secret@example.org',
    donorName: 'Hidden Name',
    mobileNumber: '9876543210',
    amount: 500,
    projectTitle: 'Books',
    orderId: 'order_Step3Test1',
    paymentId: 'pending:order_Step3Test1',
    status: 'PENDING',
    currency: 'INR'
  });

  const pendingRes = await request(app).get('/api/payment/order-status/order_Step3Test1');
  assert.equal(pendingRes.status, 200);
  assert.equal(pendingRes.body.status, 'PENDING');
  assert.equal(pendingRes.body.amount, 500);
  assert.equal(pendingRes.body.donorEmail, undefined);
  assert.equal(pendingRes.body.mobileNumber, undefined);

  await Donation.create({
    donorEmail: 'secret@example.org',
    donorName: 'Hidden Name',
    mobileNumber: '9876543210',
    amount: 500,
    projectTitle: 'Books',
    orderId: 'order_Step3Test1',
    paymentId: 'pay_Step3Settled1',
    status: 'SUCCESS',
    currency: 'INR'
  });

  const settledRes = await request(app).get('/api/payment/order-status/order_Step3Test1');
  assert.equal(settledRes.status, 200);
  assert.equal(settledRes.body.status, 'SUCCESS');
  assert.equal(typeof getPublicOrderStatus, 'function');
});

test('expire-pending-donations marks only stale PENDING orders FAILED', async () => {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const stale = await Donation.create({
    donorEmail: 'old@example.org',
    donorName: 'Old Donor',
    mobileNumber: '9876543210',
    amount: 100,
    projectTitle: 'Old',
    orderId: 'order_Stale1',
    paymentId: 'pending:order_Stale1',
    status: 'PENDING',
    currency: 'INR'
  });
  await Donation.collection.updateOne({ _id: stale._id }, { $set: { createdAt: twoHoursAgo } });

  await Donation.create({
    donorEmail: 'fresh@example.org',
    donorName: 'Fresh Donor',
    mobileNumber: '9876543210',
    amount: 100,
    projectTitle: 'Fresh',
    orderId: 'order_Fresh1',
    paymentId: 'pending:order_Fresh1',
    status: 'PENDING',
    currency: 'INR'
  });

  const res = await request(app)
    .post('/api/jobs/expire-pending-donations')
    .set('x-job-secret', CRON_SECRET);
  assert.equal(res.status, 200);
  assert.equal(res.body.expiredCount, 1);

  const staleAfter = await Donation.findById(stale._id).lean();
  const freshAfter = await Donation.findOne({ orderId: 'order_Fresh1' }).lean();
  assert.equal(staleAfter.status, 'FAILED');
  assert.equal(freshAfter.status, 'PENDING');
});

test('fieldEncryption supports v1 legacy decrypt, v2 key-ring encrypt, and rotation', () => {
  const k1 = crypto.randomBytes(32).toString('hex');
  const k2 = crypto.randomBytes(32).toString('hex');
  const prevLegacy = process.env.PII_ENCRYPTION_KEY;
  const prevRing = process.env.PII_ENCRYPTION_KEYS_JSON;
  const prevKid = process.env.PII_ENCRYPTION_ACTIVE_KID;
  try {
    delete process.env.PII_ENCRYPTION_ACTIVE_KID;
    process.env.PII_ENCRYPTION_KEY = k1;
    const v1Cipher = encryptField('123456789012');
    assert.ok(String(v1Cipher).startsWith('enc:v1:'));
    assert.equal(decryptField(v1Cipher), '123456789012');

    process.env.PII_ENCRYPTION_KEYS_JSON = JSON.stringify({ k1, k2 });
    process.env.PII_ENCRYPTION_ACTIVE_KID = 'k1';
    const v2k1 = encryptField('987654321098');
    assert.ok(String(v2k1).startsWith('enc:v2:k1:'));
    assert.equal(decryptField(v2k1), '987654321098');

    const rotatedV1 = rotateEncryptedField(v1Cipher, 'k2');
    const rotatedV2 = rotateEncryptedField(v2k1, 'k2');
    assert.ok(rotatedV1.startsWith('enc:v2:k2:'));
    assert.ok(rotatedV2.startsWith('enc:v2:k2:'));
    assert.equal(decryptField(rotatedV1), '123456789012');
    assert.equal(decryptField(rotatedV2), '987654321098');
  } finally {
    if (prevLegacy === undefined) delete process.env.PII_ENCRYPTION_KEY;
    else process.env.PII_ENCRYPTION_KEY = prevLegacy;
    if (prevRing === undefined) delete process.env.PII_ENCRYPTION_KEYS_JSON;
    else process.env.PII_ENCRYPTION_KEYS_JSON = prevRing;
    if (prevKid === undefined) delete process.env.PII_ENCRYPTION_ACTIVE_KID;
    else process.env.PII_ENCRYPTION_ACTIVE_KID = prevKid;
  }
});
