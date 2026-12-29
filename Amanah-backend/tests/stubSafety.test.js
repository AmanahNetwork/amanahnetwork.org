import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { validateStartupEnv } from '../config/env.js';
import {
  createRazorpayOrder,
  isPaymentGatewayAvailable,
  isRazorpayStubEnabled,
  reconcilePaymentWithGateway
} from '../services/paymentService.js';

/**
 * @param {Record<string, string | undefined>} patch
 * @param {() => void | Promise<void>} fn
 */
const withEnv = async (patch, fn) => {
  /** @type {Record<string, string | undefined>} */
  const prev = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

test('RAZORPAY_STUB_MODE throws when NODE_ENV=production or VERCEL_ENV=production', async () => {
  await withEnv({ RAZORPAY_STUB_MODE: 'true', NODE_ENV: 'production', VERCEL_ENV: undefined }, () => {
    assert.throws(() => isRazorpayStubEnabled(), /forbidden in production/i);
    assert.throws(() => validateStartupEnv(), /RAZORPAY_STUB_MODE/i);
  });

  await withEnv({ RAZORPAY_STUB_MODE: 'true', NODE_ENV: 'test', VERCEL_ENV: 'production' }, () => {
    assert.throws(() => isRazorpayStubEnabled(), /forbidden in production/i);
    assert.throws(() => validateStartupEnv(), /RAZORPAY_STUB_MODE/i);
  });
});

test('validateStartupEnv refuses MOCK_BANK_VERIFICATION in production', async () => {
  await withEnv(
    {
      MOCK_BANK_VERIFICATION: 'true',
      NODE_ENV: 'production',
      VERCEL_ENV: undefined,
      RAZORPAY_STUB_MODE: undefined
    },
    () => {
      assert.throws(() => validateStartupEnv(), /MOCK_BANK_VERIFICATION/i);
    }
  );
});

test('RAZORPAY_STUB_MODE works strictly in non-production test environments', async () => {
  await withEnv(
    {
      RAZORPAY_STUB_MODE: 'true',
      NODE_ENV: 'test',
      VERCEL_ENV: undefined,
      RAZORPAY_KEY_ID: undefined,
      RAZORPAY_KEY_SECRET: undefined
    },
    async () => {
      assert.equal(isRazorpayStubEnabled(), true);
      assert.equal(isPaymentGatewayAvailable(), true);
      const order = await createRazorpayOrder({
        amount: 50000,
        currency: 'INR',
        receipt: `rcpt_${crypto.randomBytes(8).toString('hex')}`
      });
      assert.match(String(order.id), /^order_stub_[a-f0-9]{16}$/);
      assert.equal(order.amount, 50000);

      const rec = await reconcilePaymentWithGateway({
        orderId: String(order.id),
        paymentId: `pay_stub_${crypto.randomBytes(6).toString('hex')}`,
        expectedAmountInr: 500
      });
      assert.equal(rec.valid, true);
      assert.equal(rec.verifiedAmountInr, 500);
    }
  );
});
