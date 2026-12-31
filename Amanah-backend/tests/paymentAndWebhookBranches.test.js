import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Razorpay from 'razorpay';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const RZP_KEY_ID = 'rzp_test_fake_id';
const RZP_KEY_SECRET = 'rzp_test_fake_secret_12345';
const RZP_WH_SECRET = 'test_rzp_webhook_secret_123';
const PAYOUT_WH_SECRET = 'test_payout_webhook_secret_123';
const TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';

process.env.NODE_ENV = 'test';
process.env.RESEND_API_KEY = 're_test_fake_key_12345';
process.env.RESEND_FROM_EMAIL = 'Test Org <noreply@example.invalid>';
process.env.CONTACT_RECEIVER_EMAIL = 'inbox@example.org';
process.env.RAZORPAY_KEY_ID = RZP_KEY_ID;
process.env.RAZORPAY_KEY_SECRET = RZP_KEY_SECRET;
process.env.RAZORPAY_WEBHOOK_SECRET = RZP_WH_SECRET;
process.env.PAYOUT_WEBHOOK_SECRET = PAYOUT_WH_SECRET;
process.env.MOCK_BANK_VERIFICATION = 'true';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.JWT_SECRET = 'test_jwt_payment_branches_32chars';
process.env.OTP_SECRET = 'test_otp_payment_branches_32chars';
process.env.MFA_ENCRYPTION_KEY = 'test_mfa_payment_branches_32chars';
process.env.SECRET_TRANSFER_PATH = TRANSFER_PATH;
process.env.PUBLIC_LOGO_URL = 'https://example.invalid/logo.png';

const origFetch = global.fetch;
let fetchHandler = async () =>
  new Response(JSON.stringify({ id: 'email_mock_default' }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

global.fetch = async (url, init) => {
  const target = String(url);
  if (new URL(target).hostname === 'api.resend.com') {
    return fetchHandler(target, init);
  }
  throw new Error(`Unexpected network call in test: ${target}`);
};

let replSet;
let app;
let Donation;
let Ledger;
let TransferAid;
let TreasuryReserve;
let WebhookEvent;
let paymentService;
let transferService;
let transferHelpers;
let webhookService;
let webhookHelpers;
let mailService;
let adminReportService;
let createTransferRouter;

function signHmac(body, secret) {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

function signPayment(orderId, paymentId, secret = RZP_KEY_SECRET) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function mockResendJson(status, payload) {
  fetchHandler = async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' }
    });
}

function baseTransferDoc(overrides = {}) {
  return {
    orgName: 'Test Org',
    address: '1 Main St',
    ciaNumber: 'CIA-TEST-1',
    email: 'org@example.org',
    amount: 100,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    status: 'PENDING',
    senderEmail: 'admin@example.org',
    ...overrides
  };
}

function resetFetchOk(id = 'email_mock_ok') {
  mockResendJson(200, { id });
}

function withRzpClientStubs(overrides, fn) {
  const client = paymentService.getRazorpayClient();
  const saved = {
    ordersCreate: client.orders.create,
    ordersFetch: client.orders.fetch,
    paymentsFetch: client.payments.fetch,
    paymentsAll: client.payments.all
  };
  if (overrides.ordersCreate) client.orders.create = overrides.ordersCreate;
  if (overrides.ordersFetch) client.orders.fetch = overrides.ordersFetch;
  if (overrides.paymentsFetch) client.payments.fetch = overrides.paymentsFetch;
  if (overrides.paymentsAll) client.payments.all = overrides.paymentsAll;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      client.orders.create = saved.ordersCreate;
      client.orders.fetch = saved.ordersFetch;
      client.payments.fetch = saved.paymentsFetch;
      client.payments.all = saved.paymentsAll;
    });
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGO_URI = replSet.getUri('payment_webhook_branches_db');

  ({ default: app } = await import('../api/server.js'));
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  ({ default: TransferAid } = await import('../models/TransferAid.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  ({ default: WebhookEvent } = await import('../models/WebhookEvent.js'));
  paymentService = await import('../services/paymentService.js');
  transferService = await import('../services/transferService.js');
  transferHelpers = await import('../services/transferHelpers.js');
  webhookService = await import('../services/webhookService.js');
  webhookHelpers = await import('../services/webhookHelpers.js');
  mailService = await import('../services/mailService.js');
  adminReportService = await import('../services/adminReportService.js');
  ({ createTransferRouter } = await import('../routes/transfers.js'));

  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([
    Donation.init(),
    Ledger.init(),
    TransferAid.init(),
    TreasuryReserve.init(),
    WebhookEvent.init()
  ]);
});

beforeEach(async () => {
  resetFetchOk();
  process.env.RAZORPAY_KEY_ID = RZP_KEY_ID;
  process.env.RAZORPAY_KEY_SECRET = RZP_KEY_SECRET;
  process.env.MOCK_BANK_VERIFICATION = 'true';
  process.env.CONTACT_RECEIVER_EMAIL = 'inbox@example.org';
  await Promise.all([
    Donation.deleteMany({}),
    Ledger.deleteMany({}),
    TransferAid.deleteMany({}),
    TreasuryReserve.deleteMany({}),
    WebhookEvent.deleteMany({})
  ]);
});

after(async () => {
  global.fetch = origFetch;
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('paymentService covers order creation, list retries, reconcile mismatches, and RazorpayX bank validation', async () => {
  let listCalls = 0;
  await withRzpClientStubs(
    {
      ordersCreate: async (params) => ({ id: 'order_stub_1', ...params }),
      paymentsAll: async () => {
        listCalls += 1;
        if (listCalls === 1) {
          const err = new Error('rate limited');
          err.statusCode = 429;
          throw err;
        }
        return { items: [{ id: 'pay_listed_1', amount: 50000 }] };
      },
      paymentsFetch: async () => ({
        id: 'pay_rec_1',
        order_id: 'order_rec_1',
        currency: 'INR',
        amount: 50000,
        status: 'captured'
      }),
      ordersFetch: async () => ({ id: 'order_rec_1', currency: 'INR', amount: 50000 })
    },
    async () => {
      const order = await paymentService.createRazorpayOrder({ amount: 50000, currency: 'INR' });
      assert.equal(order.id, 'order_stub_1');

      const listed = await paymentService.listRazorpayPayments({ count: 5 });
      assert.equal(listed.items.length, 1);
      assert.equal(listCalls, 2);

      const ok = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_rec_1',
        paymentId: 'pay_rec_1',
        expectedAmountInr: 500
      });
      assert.deepEqual(ok, { valid: true, verifiedAmountInr: 500, currency: 'INR' });
    }
  );

  // Reconcile error branches: missing payment, order mismatch, currency mismatch, bad minor, bad status
  await withRzpClientStubs(
    {
      paymentsFetch: async () => null,
      ordersFetch: async () => ({ id: 'order_x', currency: 'INR', amount: 10000 })
    },
    async () => {
      const res = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_x',
        paymentId: 'pay_x',
        expectedAmountInr: 100
      });
      assert.equal(res.valid, false);
      assert.match(res.reason, /Unable to fetch/i);
    }
  );

  await withRzpClientStubs(
    {
      paymentsFetch: async () => ({ order_id: 'other', currency: 'INR', amount: 10000, status: 'captured' }),
      ordersFetch: async () => ({ id: 'order_x', currency: 'INR', amount: 10000 })
    },
    async () => {
      const res = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_x',
        paymentId: 'pay_x',
        expectedAmountInr: 100
      });
      assert.match(res.reason, /order mismatch/i);
    }
  );

  await withRzpClientStubs(
    {
      paymentsFetch: async () => ({ order_id: 'order_x', currency: 'USD', amount: 10000, status: 'captured' }),
      ordersFetch: async () => ({ id: 'order_x', currency: 'INR', amount: 10000 })
    },
    async () => {
      const res = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_x',
        paymentId: 'pay_x',
        expectedAmountInr: 100
      });
      assert.match(res.reason, /currency/i);
    }
  );

  await withRzpClientStubs(
    {
      paymentsFetch: async () => ({ order_id: 'order_x', currency: 'INR', amount: 10000, status: 'failed' }),
      ordersFetch: async () => ({ id: 'order_x', currency: 'INR', amount: 10000 })
    },
    async () => {
      const badAmt = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_x',
        paymentId: 'pay_x',
        expectedAmountInr: 0
      });
      assert.match(badAmt.reason, /amount mismatch/i);

      const badStatus = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_x',
        paymentId: 'pay_x',
        expectedAmountInr: 100
      });
      assert.match(badStatus.reason, /Unexpected payment status/i);

      const parseErrAmt = await paymentService.reconcilePaymentWithGateway({
        orderId: 'order_x',
        paymentId: 'pay_x',
        expectedAmountInr: 'not-a-number'
      });
      assert.match(parseErrAmt.reason, /amount mismatch/i);
    }
  );

  // RazorpayX validation branches: unwired 503, active true, inactive false
  process.env.MOCK_BANK_VERIFICATION = 'false';
  process.env.RAZORPAYX_KEY_ID = 'rzpx_test_fake';
  process.env.RAZORPAYX_KEY_SECRET = 'rzpx_secret_fake';
  process.env.RAZORPAYX_ACCOUNT_NUMBER = '2323230000123456';
  const origAddResources = Razorpay.prototype.addResources;
  try {
    await assert.rejects(
      () =>
        paymentService.verifyBankAccountWithGateway({
          accountNumber: '123456789012',
          ifsc: 'SBIN0001234',
          orgName: 'Hope Trust'
        }),
      (err) => err.status === 503 && /not yet wired/i.test(err.message)
    );

    Razorpay.prototype.addResources = function stubbedActive() {
      origAddResources.call(this);
      this.accounts = { validate: async () => ({ status: 'active' }) };
    };
    const activeRes = await paymentService.verifyBankAccountWithGateway({
      accountNumber: '123456789012',
      ifsc: 'SBIN0001234'
    });
    assert.equal(activeRes.valid, true);

    Razorpay.prototype.addResources = function stubbedInactive() {
      origAddResources.call(this);
      this.accounts = { validate: async () => ({ status: 'invalid' }) };
    };
    const inactiveRes = await paymentService.verifyBankAccountWithGateway({
      accountNumber: '123456789012',
      ifsc: 'SBIN0001234',
      orgName: 'Hope Trust'
    });
    assert.equal(inactiveRes.valid, false);
  } finally {
    Razorpay.prototype.addResources = origAddResources;
    process.env.MOCK_BANK_VERIFICATION = 'true';
    process.env.RAZORPAYX_KEY_ID = '';
    process.env.RAZORPAYX_KEY_SECRET = '';
    process.env.RAZORPAYX_ACCOUNT_NUMBER = '';
  }
});

test('payments routes cover create-order, verify full flow, duplicate replay, receipt warning, and verify-bank', async () => {
  await withRzpClientStubs(
    {
      ordersCreate: async (params) => ({ id: 'order_route_1', ...params })
    },
    async () => {
      const withKey = await request(app)
        .post('/api/payment/create-order')
        .set('Idempotency-Key', `order-${'b'.repeat(12)}`)
        .send({
          amount: 250,
          donorEmail: 'donor@example.org',
          donorName: 'Amina Khan',
          mobileNumber: '9876543210',
          projectTitle: 'School Books'
        });
      assert.equal(withKey.status, 200);
      assert.match(withKey.body.receipt, /^rcpt_[a-f0-9]{24}$/);

      const noKey = await request(app).post('/api/payment/create-order').send({
        amount: 250,
        donorEmail: 'donor@example.org',
        donorName: 'Amina Khan',
        mobileNumber: '9876543210'
      });
      assert.equal(noKey.status, 200);
      assert.match(noKey.body.receipt, /^rcpt_[a-f0-9]{24}$/);
    }
  );

  await withRzpClientStubs(
    {
      ordersCreate: async () => {
        throw new Error('gateway down');
      }
    },
    async () => {
      const errOrder = await request(app).post('/api/payment/create-order').send({
        amount: 250,
        donorEmail: 'donor@example.org',
        donorName: 'Amina Khan',
        mobileNumber: '9876543210'
      });
      assert.equal(errOrder.status, 500);
    }
  );

  // Full /api/payment/verify success, duplicate replay, mismatch, bad email, and mail failure best-effort
  const orderId = 'order_verify_1';
  const paymentId = 'pay_verify_1';
  const sig = signPayment(orderId, paymentId);

  await withRzpClientStubs(
    {
      paymentsFetch: async () => ({
        id: paymentId,
        order_id: orderId,
        currency: 'INR',
        amount: 30000,
        status: 'captured'
      }),
      ordersFetch: async () => ({ id: orderId, currency: 'INR', amount: 30000 })
    },
    async () => {
      // Force mail rejection to cover best-effort receipt warning path
      fetchHandler = async () => {
        throw new Error('resend socket closed');
      };
      const verified = await request(app).post('/api/payment/verify').send({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
        donorEmail: 'donor@example.org',
        donorName: 'Amina Khan',
        mobileNumber: '9876543210',
        projectTitle: 'Clean Water',
        amount: 300
      });
      assert.equal(verified.status, 200);
      assert.equal(verified.body.status, 'success');

      // Duplicate replay returns 200 immediately without double-crediting
      const replay = await request(app).post('/api/payment/verify').send({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
        donorEmail: 'donor@example.org',
        amount: 300
      });
      assert.equal(replay.status, 200);
      assert.match(replay.body.message, /already verified/i);

      // Invalid donor email after valid reconciliation returns 400
      const badEmail = await request(app).post('/api/payment/verify').send({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
        donorEmail: 'bad@mailinator.com',
        amount: 300
      });
      assert.equal(badEmail.status, 400);

      // Reconciliation mismatch returns 400
      const mismatch = await request(app).post('/api/payment/verify').send({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
        donorEmail: 'donor@example.org',
        amount: 999
      });
      assert.equal(mismatch.status, 400);
    }
  );

  const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
  assert.equal(reserve.balance, 300);

  // Verify bank invalid (400) via RazorpayX stub & 500 error path
  process.env.MOCK_BANK_VERIFICATION = 'false';
  process.env.RAZORPAYX_KEY_ID = 'rzpx_test_fake';
  process.env.RAZORPAYX_KEY_SECRET = 'rzpx_secret_fake';
  process.env.RAZORPAYX_ACCOUNT_NUMBER = '2323230000123456';
  const origAddResources = Razorpay.prototype.addResources;
  try {
    Razorpay.prototype.addResources = function stubFail() {
      origAddResources.call(this);
      this.accounts = { validate: async () => ({ status: 'inactive' }) };
    };
    const invalidBank = await request(app).post('/api/verify-bank').send({
      accountNumber: '123456789012',
      ifsc: 'SBIN0001234'
    });
    assert.equal(invalidBank.status, 400);

    Razorpay.prototype.addResources = function stubThrow() {
      origAddResources.call(this);
      this.accounts = {
        validate: async () => {
          throw new Error('upstream boom');
        }
      };
    };
    const boomBank = await request(app).post('/api/verify-bank').send({
      accountNumber: '123456789012',
      ifsc: 'SBIN0001234'
    });
    assert.equal(boomBank.status, 500);
  } finally {
    Razorpay.prototype.addResources = origAddResources;
    process.env.MOCK_BANK_VERIFICATION = 'true';
    process.env.RAZORPAYX_KEY_ID = '';
    process.env.RAZORPAYX_KEY_SECRET = '';
    process.env.RAZORPAYX_ACCOUNT_NUMBER = '';
  }

  // Contact route covers 503 unconfigured inbox, 200 success, and 502 Resend error
  process.env.CONTACT_RECEIVER_EMAIL = '';
  const noInbox = await request(app).post('/api/contact').send({
    name: 'Visitor',
    email: 'visitor@example.org',
    message: 'Interested in volunteering.'
  });
  assert.equal(noInbox.status, 503);

  process.env.CONTACT_RECEIVER_EMAIL = 'inbox@example.org';
  resetFetchOk('email_contact_1');
  const contactOk = await request(app).post('/api/contact').send({
    name: 'Visitor',
    email: 'visitor@example.org',
    message: 'Interested in volunteering.'
  });
  assert.equal(contactOk.status, 200);

  mockResendJson(400, { name: 'validation_error', message: 'Invalid from address' });
  const contactFail = await request(app).post('/api/contact').send({
    name: 'Visitor',
    email: 'visitor@example.org',
    mobile: '9876543210',
    message: 'Interested in volunteering.'
  });
  assert.equal(contactFail.status, 502);
});

test('mailService covers Resend delivery success, fallback html, API errors, retries, and report truncation', async () => {
  const htmlWithLogo = mailService.renderOfficialEmailHtml({
    contentHtml: '<p>With logo</p>'
  });
  assert.match(htmlWithLogo, /logo\.png/);
  assert.doesNotMatch(htmlWithLogo, /mso-hide: all/);

  resetFetchOk('email_ok_42');
  const sent = await mailService.sendMailHelper({
    to: 'User@Example.org',
    subject: 'Plain test',
    text: '<b>Safe</b>',
    replyTo: 'reply@example.org'
  });
  assert.deepEqual(sent, { success: true, provider: 'resend', id: 'email_ok_42' });

  // Resend SDK catches thrown fetch errors and returns a structured failure without throwing
  let attempts = 0;
  fetchHandler = async () => {
    attempts += 1;
    throw Object.assign(new Error('socket reset'), { code: 'ECONNRESET' });
  };
  const failedFetch = await mailService.sendDonationEmail('donor@example.org', '', 150, 'pay_m_1');
  assert.equal(failedFetch.success, false);
  assert.equal(attempts, 1);

  mockResendJson(422, { name: 'validation_error', message: 'Bad recipient domain' });
  const apiErr = await mailService.sendMailHelper({
    to: 'bad@example.org',
    subject: 'Fail',
    html: '<p>x</p>'
  });
  assert.equal(apiErr.success, false);

  fetchHandler = async () => {
    throw new Error('network down');
  };
  const thrown = await mailService.sendMailHelper({
    to: 'bad@example.org',
    subject: 'Throw',
    text: 'x'
  });
  assert.equal(thrown.success, false);
  assert.match(thrown.error, /Unable to fetch|network/i);

  // adminReportService query builder & ledger email truncation notice
  assert.deepEqual(adminReportService.buildLedgerQuery({ actionType: 'ALL' }), {});
  assert.deepEqual(adminReportService.buildLedgerQuery({ actionType: 'RECEIVED' }), {
    actionType: 'RECEIVED'
  });
  assert.deepEqual(adminReportService.buildLedgerQuery({ actionType: 'BOGUS' }), {
    actionType: '__INVALID__'
  });
  assert.deepEqual(
    adminReportService.buildLedgerQuery({ from: 'bad-date', to: '2026-12-01' }),
    {}
  );
  const ranged = adminReportService.buildLedgerQuery({ from: '2026-12-01', to: '2026-12-10' });
  assert.ok(ranged.timestamp.$gte instanceof Date);
  assert.ok(ranged.timestamp.$lte instanceof Date);

  const truncatedEmail = adminReportService.buildLedgerEmailPayload({
    ledgerEntries: [
      {
        timestamp: new Date('2026-12-01T10:00:00Z'),
        actionType: 'SPENT',
        target: 'Clinic',
        amount: 200,
        transactionId: 'trf_trunc_1'
      }
    ],
    totalReceived: 500,
    totalSpent: 200,
    totalCount: 10
  });
  assert.match(truncatedEmail.html, /Partial Table Notice/i);
  assert.match(truncatedEmail.text, /truncated to latest 1 of 10/i);

  const emptyEmail = adminReportService.buildLedgerEmailPayload({
    ledgerEntries: [],
    totalReceived: 0,
    totalSpent: 0
  });
  assert.match(emptyEmail.html, /No ledger entries found/i);
});

test('transferService and transferHelpers cover refunds, pending/duplicate 409, INITIATED 202, and router guards', async () => {
  assert.throws(() => createTransferRouter('relative-path'), /Invalid secretTransferPath/);

  // checkExistingTransfer variants
  const settledNoPayload = transferHelpers.checkExistingTransfer(
    { _id: 'tx_1', status: 'SETTLED' },
    '****1234'
  );
  assert.equal(settledNoPayload.status, 200);
  assert.equal(settledNoPayload.body.replayed, true);

  const inProgress = transferHelpers.checkExistingTransfer(
    { _id: 'tx_2', status: 'PENDING' },
    '****1234'
  );
  assert.equal(inProgress.status, 409);
  assert.match(inProgress.body.error, /already in progress/i);

  // createPendingTransfer duplicate key 11000
  const transferDoc = await TransferAid.create(
    baseTransferDoc({ orgName: 'Dup Org', idempotencyKey: 'idem-dup-key-1' })
  );
  const dupRes = await transferHelpers.createPendingTransfer({
    orgName: 'Dup Org',
    address: '1 Main St',
    ciaNumber: 'CIA-TEST-1',
    email: 'org@example.org',
    amount: 100,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    idempotencyKey: 'idem-dup-key-1',
    status: 'PENDING',
    senderEmail: 'admin@example.org',
    authorizedAt: new Date()
  });
  assert.equal(dupRes.errorResponse.status, 409);

  // handleTransferError: definitive failure refunds INITIATED reserve once (502), never PENDING
  await TreasuryReserve.create({ _id: 'MAIN_INR', balance: 500, balanceMinor: 50000 });
  const org = { reserveId: 'MAIN_INR' };
  const defErr = Object.assign(new Error('BANK_REJECTED'), { isDefinitiveFailure: true });
  const pendingNoRefund = await transferHelpers.handleTransferError({
    error: defErr,
    session: null,
    transferDoc,
    org,
    amount: 100
  });
  assert.equal(pendingNoRefund.status, 502);
  assert.equal(pendingNoRefund.body.refunded, false);
  assert.equal((await TreasuryReserve.findById('MAIN_INR').lean()).balance, 500);

  const refundDoc = await TransferAid.create(
    baseTransferDoc({ orgName: 'Refund Org', idempotencyKey: 'idem-refund-key-1', status: 'INITIATED' })
  );
  const refunded = await transferHelpers.handleTransferError({
    error: defErr,
    session: null,
    transferDoc: refundDoc,
    org,
    amount: 100
  });
  assert.equal(refunded.status, 502);
  assert.equal(refunded.body.refunded, true);
  assert.equal((await TreasuryReserve.findById('MAIN_INR').lean()).balance, 600);

  // handleTransferError: INITIATED returns 202
  const initiatedDoc = await TransferAid.create(
    baseTransferDoc({
      orgName: 'Init Org',
      idempotencyKey: 'idem-init-key-1',
      status: 'INITIATED'
    })
  );
  const pending202 = await transferHelpers.handleTransferError({
    error: new Error('network timeout'),
    session: null,
    transferDoc: initiatedDoc,
    org,
    amount: 100
  });
  assert.equal(pending202.status, 202);
  assert.equal(pending202.body.status, 'INITIATED');

  // handleTransferError: PENDING gets marked FAILED & 503/500 passthrough
  const pendingDoc = await TransferAid.create(
    baseTransferDoc({ orgName: 'Pend Org', amount: 50, idempotencyKey: 'idem-pend-key-1' })
  );
  const err503 = await transferHelpers.handleTransferError({
    error: Object.assign(new Error('unavailable'), { status: 503 }),
    session: null,
    transferDoc: pendingDoc,
    org,
    amount: 50
  });
  assert.equal(err503.status, 503);
  assert.equal((await TransferAid.findById(pendingDoc._id).lean()).status, 'FAILED');

  // executeAidTransfer: bank verification failed (400) & tx unavailable (503)
  process.env.MOCK_BANK_VERIFICATION = 'false';
  process.env.RAZORPAYX_KEY_ID = 'rzpx_test_fake';
  process.env.RAZORPAYX_KEY_SECRET = 'rzpx_secret_fake';
  process.env.RAZORPAYX_ACCOUNT_NUMBER = '2323230000123456';
  const origAddResources = Razorpay.prototype.addResources;
  try {
    Razorpay.prototype.addResources = function stubInvalid() {
      origAddResources.call(this);
      this.accounts = { validate: async () => ({ status: 'closed' }) };
    };
    const bankFail = await transferService.executeAidTransfer({
      req: { user: { _id: new mongoose.Types.ObjectId(), email: 'a@example.org', role: 'AGENT' } },
      transferData: {
        orgName: 'Fail Bank',
        address: '1 Main St',
        ciaNumber: 'CIA-BANK-1',
        email: 'bank@example.org',
        amount: 50,
        accountNumber: '123456789012',
        ifscCode: 'SBIN0001234'
      },
      idempotencyKey: `bank-${'c'.repeat(12)}`
    });
    assert.equal(bankFail.status, 400);
  } finally {
    Razorpay.prototype.addResources = origAddResources;
    process.env.MOCK_BANK_VERIFICATION = 'true';
    process.env.RAZORPAYX_KEY_ID = '';
    process.env.RAZORPAYX_KEY_SECRET = '';
    process.env.RAZORPAYX_ACCOUNT_NUMBER = '';
  }

  const origStartSession = mongoose.startSession;
  mongoose.startSession = async () => {
    throw new Error('replica set unavailable');
  };
  try {
    const txFail = await transferService.executeAidTransfer({
      req: { user: { _id: new mongoose.Types.ObjectId(), email: 'a@example.org', role: 'ADMIN' } },
      transferData: {
        orgName: 'Tx Fail',
        address: '1 Main St',
        ciaNumber: 'CIA-TX-1',
        email: 'tx@example.org',
        amount: 50,
        accountNumber: '123456789012',
        ifscCode: 'SBIN0001234'
      },
      idempotencyKey: 'idem-tx-fail-001'
    });
    assert.equal(txFail.status, 503);
  } finally {
    mongoose.startSession = origStartSession;
  }

  // sendDisbursementEmail handles thrown sendMailHelper cleanly
  fetchHandler = async () => {
    throw new Error('mail boom');
  };
  await transferHelpers.sendDisbursementEmail({
    email: 'ben@example.org',
    orgName: 'Hope Trust',
    amount: 100,
    maskedAcc: '****9012',
    txId: 'tx_mail_1',
    org: {
      name: 'Test Org',
      shortName: 'Test',
      currency: 'INR',
      currencySymbol: '₹',
      primaryColor: '#284D3D',
      formatAmount: (v) => String(v)
    }
  });
});

test('webhookService and webhookHelpers cover payout settled, idempotent replay, 404, and rawBody helper', async () => {
  assert.equal(
    webhookService.getRawBodyBuffer({ body: { hello: 'world' } }).toString('utf8'),
    '{"hello":"world"}'
  );
  assert.equal(
    webhookService.getRawBodyBuffer({ rawBody: Buffer.from('raw-bytes') }).toString('utf8'),
    'raw-bytes'
  );
  assert.equal(webhookService.buildTransferLookup('bad-id', null), null);
  assert.deepEqual(webhookService.buildTransferLookup('bad-id', 'pout_only'), {
    providerPayoutId: 'pout_only'
  });

  // Settled payout webhook creates SPENT ledger entry and deduplicates already-settled transfer
  const transfer = await TransferAid.create(
    baseTransferDoc({
      orgName: 'Settle Org',
      amount: 400,
      ifscCode: 'HDFC0001234',
      idempotencyKey: 'idem-wh-settle-1',
      status: 'INITIATED',
      providerPayoutId: 'pout_settle_1'
    })
  );

  const settlePayload = JSON.stringify({
    event: 'payout.processed',
    payload: { payout: { entity: { id: 'pout_settle_1', reference_id: String(transfer._id) } } }
  });
  const sig = signHmac(settlePayload, PAYOUT_WH_SECRET);

  const s1 = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sig)
    .set('x-payout-event-id', 'evt_settle_1')
    .send(settlePayload);
  assert.equal(s1.status, 200);
  assert.equal(s1.body.status, 'SETTLED');
  assert.equal(await Ledger.countDocuments({ actionType: 'SPENT', transactionId: String(transfer._id) }), 1);

  const s2 = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', sig)
    .set('x-payout-event-id', 'evt_settle_2')
    .send(settlePayload);
  assert.equal(s2.status, 200);
  assert.equal(s2.body.idempotent, true);

  // Payout webhook for nonexistent transfer returns 404
  const notFoundPayload = JSON.stringify({
    event: 'payout.processed',
    payload: {
      payout: { entity: { id: 'pout_missing_1', reference_id: new mongoose.Types.ObjectId().toString() } }
    }
  });
  const nfRes = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', signHmac(notFoundPayload, PAYOUT_WH_SECRET))
    .set('x-payout-event-id', 'evt_nf_1')
    .send(notFoundPayload);
  assert.equal(nfRes.status, 404);

  // Payout webhook missing valid referenceId/providerPayoutId returns 400
  const noRefPayload = JSON.stringify({ event: 'payout.processed', payload: { payout: { entity: {} } } });
  const noRefRes = await request(app)
    .post('/api/webhooks/payout')
    .set('Content-Type', 'application/json')
    .set('x-payout-signature', signHmac(noRefPayload, PAYOUT_WH_SECRET))
    .send(noRefPayload);
  assert.equal(noRefRes.status, 400);

  // Razorpay webhook invalid JSON returns 400; missing eventId returns 400; refund duplicate no-op
  const badJson = '{broken';
  const badJsonRes = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signHmac(badJson, RZP_WH_SECRET))
    .send(badJson);
  assert.equal(badJsonRes.status, 400);

  const noEvtPayload = JSON.stringify({ event: 'payment.captured', payload: {} });
  const noEvtRes = await request(app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signHmac(noEvtPayload, RZP_WH_SECRET))
    .send(noEvtPayload);
  assert.equal(noEvtRes.status, 400);

  // Direct check of recordPayoutAudit for FAILED branch
  await webhookHelpers.recordPayoutAudit({
    req: { headers: {}, ip: '127.0.0.1' },
    outcome: { ok: true, status: 'FAILED', transactionId: transfer._id },
    providerPayoutId: 'pout_fail_x',
    failureReason: 'DECLINED',
    eventId: 'evt_audit_fail'
  });

  // Malformed captured & refund webhook events return gracefully without throwing
  const capRes = await webhookService.processRazorpayWebhookEvent({
    eventId: 'evt_cap_empty',
    event: { event: 'payment.captured', payload: { payment: { entity: { amount: 0 } } } }
  });
  assert.equal(capRes.status, 200);

  const rfndRes = await webhookService.processRazorpayWebhookEvent({
    eventId: 'evt_rfnd_empty',
    event: { event: 'refund.processed', payload: { refund: { entity: { amount: -10 } } } }
  });
  assert.equal(rfndRes.status, 200);
});
