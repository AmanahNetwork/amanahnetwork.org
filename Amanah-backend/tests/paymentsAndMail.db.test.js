import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet;
let app;
let Donation;
let Ledger;
let TreasuryReserve;
let mailService;
let adminReportsController;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replSet.getUri();
  process.env.UPSTASH_REDIS_REST_URL = '';
  process.env.UPSTASH_REDIS_REST_TOKEN = '';
  process.env.RESEND_API_KEY = '';
  process.env.RAZORPAY_KEY_ID = '';
  process.env.RAZORPAY_KEY_SECRET = '';
  process.env.MOCK_BANK_VERIFICATION = 'true';
  process.env.JWT_SECRET = 'test_jwt_wave3_payments_1234567890';
  process.env.OTP_SECRET = 'test_otp_wave3_payments_1234567890';
  process.env.MFA_ENCRYPTION_KEY = 'test_mfa_wave3_payments_1234567890';

  ({ default: app } = await import('../api/server.js'));
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  mailService = await import('../services/mailService.js');
  adminReportsController = await import('../controllers/adminReportsController.js');

  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([Donation.init(), Ledger.init(), TreasuryReserve.init()]);
});

beforeEach(async () => {
  await Promise.all([Donation.deleteMany({}), Ledger.deleteMany({}), TreasuryReserve.deleteMany({})]);
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('mailService renders escaped official email HTML and validates recipient/unconfigured states', async () => {
  const html = mailService.renderOfficialEmailHtml({
    title: '<script>alert(1)</script>',
    preheader: 'Preview <b>text</b>',
    contentHtml: '<p>Hello</p>',
    footerNote: 'Ref: 123'
  });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Ref: 123/);

  const badRecipient = await mailService.sendMailHelper({
    to: 'not-an-email',
    subject: 'Test',
    text: 'Body'
  });
  assert.equal(badRecipient.success, false);
  assert.match(badRecipient.error, /Invalid recipient/i);

  const skipped = await mailService.sendDonationEmail(
    'donor@example.org',
    'Amina <Khan>',
    500,
    'pay_test_1'
  );
  assert.equal(skipped.success, false);
  assert.match(skipped.error, /Resend API key is not configured/i);
});

test('payments routes handle validation, unconfigured 503, and mocked bank verification', async () => {
  const badOrder = await request(app).post('/api/payment/create-order').send({
    amount: 0,
    donorEmail: 'donor@example.org',
    donorName: 'Amina',
    mobileNumber: '9876543210'
  });
  assert.equal(badOrder.status, 400);

  const disposableOrder = await request(app).post('/api/payment/create-order').send({
    amount: 100,
    donorEmail: 'fake@mailinator.com',
    donorName: 'Amina',
    mobileNumber: '9876543210'
  });
  assert.equal(disposableOrder.status, 400);

  const noGatewayOrder = await request(app)
    .post('/api/payment/create-order')
    .set('Idempotency-Key', 'idem-order-key-001')
    .send({
      amount: 100,
      donorEmail: 'donor@example.org',
      donorName: 'Mohammad Abdul Rahman Khan',
      mobileNumber: '9876543210'
    });
  assert.equal(noGatewayOrder.status, 503);

  const badSig = await request(app).post('/api/payment/verify').send({
    razorpay_order_id: 'order_x',
    razorpay_payment_id: 'pay_x',
    razorpay_signature: 'invalid_sig'
  });
  assert.equal(badSig.status, 503);

  process.env.RAZORPAY_KEY_SECRET = 'test_secret_wave3';
  const mismatch = await request(app).post('/api/payment/verify').send({
    razorpay_order_id: 'order_x',
    razorpay_payment_id: 'pay_x',
    razorpay_signature: crypto.createHmac('sha256', 'wrong').update('order_x|pay_x').digest('hex')
  });
  assert.equal(mismatch.status, 400);
  process.env.RAZORPAY_KEY_SECRET = '';

  const bankOk = await request(app).post('/api/verify-bank').send({
    accountNumber: '123456789012',
    ifsc: 'SBIN0001234',
    orgName: 'Hope Trust'
  });
  assert.equal(bankOk.status, 200);
  assert.equal(bankOk.body.valid, true);

  process.env.MOCK_BANK_VERIFICATION = 'false';
  const bankUnavail = await request(app).post('/api/verify-bank').send({
    accountNumber: '123456789012',
    ifsc: 'SBIN0001234'
  });
  assert.equal(bankUnavail.status, 503);
  process.env.MOCK_BANK_VERIFICATION = 'true';
});

test('adminReportsController caches analytics when enabled and invalidates cleanly', async () => {
  await Ledger.create({
    actionType: 'RECEIVED',
    target: 'Donor Cache',
    amount: 250,
    amountMinor: 25000,
    transactionId: 'pay_cache_1',
    timestamp: new Date()
  });

  const makeRes = () => {
    const headers = {};
    return {
      headers,
      body: null,
      statusCode: 200,
      setHeader(k, v) {
        headers[k] = v;
      },
      json(data) {
        this.body = data;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      }
    };
  };

  process.env.NODE_ENV = 'development';
  adminReportsController.invalidateAnalyticsCache();
  try {
    const res1 = makeRes();
    await adminReportsController.getAnalytics({}, res1);
    assert.equal(res1.headers['X-Cache'], 'MISS');
    assert.equal(res1.body.balance, 250);
    assert.equal(res1.body.balanceMinor, 25000);

    const res2 = makeRes();
    await adminReportsController.getAnalytics({}, res2);
    assert.equal(res2.headers['X-Cache'], 'HIT');
    assert.equal(res2.body.balanceMinor, 25000);
  } finally {
    adminReportsController.invalidateAnalyticsCache();
    process.env.NODE_ENV = 'test';
  }
});
