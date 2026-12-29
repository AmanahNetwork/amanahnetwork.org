import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet;
let TransferAid;
let TreasuryReserve;
let Ledger;
let paymentService;
let transferService;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replSet.getUri();
  process.env.UPSTASH_REDIS_REST_URL = '';
  process.env.UPSTASH_REDIS_REST_TOKEN = '';
  process.env.RESEND_API_KEY = '';
  process.env.RAZORPAY_KEY_ID = '';
  process.env.RAZORPAY_KEY_SECRET = '';
  process.env.RAZORPAYX_KEY_ID = '';
  process.env.RAZORPAYX_KEY_SECRET = '';
  process.env.RAZORPAYX_ACCOUNT_NUMBER = '';
  process.env.MOCK_BANK_VERIFICATION = 'true';
  process.env.MFA_ENCRYPTION_KEY = 'test_mfa_key_wave2_transfer_12345';

  ({ default: TransferAid } = await import('../models/TransferAid.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  paymentService = await import('../services/paymentService.js');
  transferService = await import('../services/transferService.js');

  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([TransferAid.init(), TreasuryReserve.init(), Ledger.init()]);
});

beforeEach(async () => {
  await Promise.all([
    TransferAid.deleteMany({}),
    TreasuryReserve.deleteMany({}),
    Ledger.deleteMany({})
  ]);
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('paymentService guards unconfigured gateway and verifies HMAC signatures cleanly', async () => {
  await assert.rejects(() => paymentService.createRazorpayOrder({ amount: 100 }), /not configured/);
  await assert.rejects(() => paymentService.listRazorpayPayments({ count: 1 }), /not configured/);
  await assert.rejects(
    () =>
      paymentService.reconcilePaymentWithGateway({
        orderId: 'o1',
        paymentId: 'p1',
        expectedAmountInr: 100
      }),
    /not configured/
  );
  assert.throws(
    () => paymentService.verifyPaymentSignature({ orderId: 'o', paymentId: 'p', signature: 's' }),
    /not configured/
  );

  process.env.RAZORPAY_KEY_SECRET = 'test_hmac_secret_123';
  assert.equal(
    paymentService.verifyPaymentSignature({ orderId: '', paymentId: 'p', signature: 's' }),
    false
  );
  const validSig = crypto
    .createHmac('sha256', 'test_hmac_secret_123')
    .update('order_1|pay_1')
    .digest('hex');
  assert.equal(
    paymentService.verifyPaymentSignature({
      orderId: 'order_1',
      paymentId: 'pay_1',
      signature: validSig
    }),
    true
  );
  assert.equal(
    paymentService.verifyPaymentSignature({
      orderId: 'order_1',
      paymentId: 'pay_1',
      signature: 'wrong_sig'
    }),
    false
  );

  const mockBank = await paymentService.verifyBankAccountWithGateway({
    accountNumber: '123456789012',
    ifsc: 'SBIN0001234',
    orgName: 'Hope Trust'
  });
  assert.equal(mockBank.valid, true);
  assert.equal(mockBank.mocked, true);

  process.env.MOCK_BANK_VERIFICATION = 'false';
  await assert.rejects(
    () =>
      paymentService.verifyBankAccountWithGateway({
        accountNumber: '123456789012',
        ifsc: 'SBIN0001234',
        orgName: 'Hope Trust'
      }),
    /RazorpayX/
  );
  process.env.MOCK_BANK_VERIFICATION = 'true';
  process.env.RAZORPAY_KEY_SECRET = '';
});

test('executeAidTransfer handles success (MANUAL_BOOKKEEPING), idempotent replay, and insufficient reserve', async () => {
  await TreasuryReserve.create({ _id: 'MAIN_INR', balance: 2000, balanceMinor: 200000 });
  const fakeReq = {
    user: { _id: new mongoose.Types.ObjectId(), email: 'admin@example.org', role: 'ADMIN' },
    headers: {},
    ip: '127.0.0.1'
  };
  const baseTransfer = {
    orgName: 'Hope School Trust',
    address: '12 Main St',
    ciaNumber: 'REG-123',
    amount: 500,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    email: 'hope@example.org'
  };

  const ok = await transferService.executeAidTransfer({
    req: fakeReq,
    email: 'hope@example.org',
    transferData: baseTransfer,
    idempotencyKey: 'idem-wave2-001'
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.payoutMode, 'MANUAL_BOOKKEEPING');
  assert.equal(ok.body.status, 'SETTLED');
  assert.equal(ok.body.remainingBalance, 1500);

  const replay = await transferService.executeAidTransfer({
    req: fakeReq,
    email: 'hope@example.org',
    transferData: baseTransfer,
    idempotencyKey: 'idem-wave2-001'
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.status, 'SETTLED');

  const tooBig = await transferService.executeAidTransfer({
    req: fakeReq,
    email: 'hope@example.org',
    transferData: { ...baseTransfer, amount: 99999 },
    idempotencyKey: 'idem-wave2-002'
  });
  assert.equal(tooBig.status, 409);

  const failedReplay = await transferService.executeAidTransfer({
    req: fakeReq,
    email: 'hope@example.org',
    transferData: { ...baseTransfer, amount: 99999 },
    idempotencyKey: 'idem-wave2-002'
  });
  assert.equal(failedReplay.status, 409);
  assert.equal(failedReplay.body.status, 'FAILED');
});
