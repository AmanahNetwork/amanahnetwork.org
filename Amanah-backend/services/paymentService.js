import crypto from 'crypto';
import Razorpay from 'razorpay';
import { getOrgConfig } from '../config/orgConfig.js';
import { safeCompare } from '../utils/security.js';
import { CircuitBreaker, withRetryJitter, withTimeout } from './resilience.js';

const razorpayBreaker = new CircuitBreaker({
  name: 'razorpay',
  failureThreshold: 4,
  cooldownMs: 30000
});
const RAZORPAY_TIMEOUT_MS = 8000;

const isTransientGatewayError = (err) => {
  const status = err?.statusCode ?? err?.status ?? err?.error?.code;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  return ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND'].includes(err?.code);
};

export const createRazorpayOrder = async (orderParams) => {
  const razorpay = getRazorpayClient();
  if (!razorpay) {
    const err = new Error('Payment gateway is not configured.');
    err.status = 503;
    throw err;
  }
  return razorpayBreaker.exec(() =>
    withTimeout(
      () => razorpay.orders.create(orderParams),
      RAZORPAY_TIMEOUT_MS,
      'razorpay.orders.create'
    )
  );
};

export const listRazorpayPayments = async (queryParams) => {
  const razorpay = getRazorpayClient();
  if (!razorpay) {
    const err = new Error('Payment gateway is not configured.');
    err.status = 503;
    throw err;
  }
  return razorpayBreaker.exec(() =>
    withRetryJitter(
      () =>
        withTimeout(
          () => razorpay.payments.all(queryParams),
          RAZORPAY_TIMEOUT_MS,
          'razorpay.payments.all'
        ),
      { retries: 1, baseDelayMs: 150, shouldRetry: isTransientGatewayError }
    )
  );
};

export const getRazorpayClient = () => {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) return null;
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
};

export const verifyPaymentSignature = ({ orderId, paymentId, signature }) => {
  const rzpSecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!rzpSecret) {
    const err = new Error('Payment verification service is not configured.');
    err.status = 503;
    throw err;
  }
  if (!orderId || !paymentId || !signature) return false;
  const hmac = crypto.createHmac('sha256', rzpSecret);
  hmac.update(`${orderId}|${paymentId}`);
  const generatedSignature = hmac.digest('hex');
  return safeCompare(generatedSignature, signature);
};

export const reconcilePaymentWithGateway = async ({ orderId, paymentId, expectedAmountInr }) => {
  const razorpay = getRazorpayClient();
  if (!razorpay) {
    const err = new Error('Payment gateway is not configured.');
    err.status = 503;
    throw err;
  }

  const [payment, order] = await razorpayBreaker.exec(() =>
    withRetryJitter(
      () =>
        withTimeout(
          () => Promise.all([razorpay.payments.fetch(paymentId), razorpay.orders.fetch(orderId)]),
          RAZORPAY_TIMEOUT_MS,
          'razorpay.reconcile'
        ),
      { retries: 1, baseDelayMs: 150, shouldRetry: isTransientGatewayError }
    )
  );

  if (!payment || !order) {
    return { valid: false, reason: 'Unable to fetch payment or order from Razorpay.' };
  }
  if (payment.order_id !== orderId || order.id !== orderId) {
    return { valid: false, reason: 'Payment order mismatch.' };
  }
  const supportedCurrency = getOrgConfig().currency;
  if (payment.currency !== supportedCurrency || order.currency !== supportedCurrency) {
    return { valid: false, reason: 'Unsupported payment currency.' };
  }

  const expectedPaise = Math.round(Number(expectedAmountInr) * 100);
  if (
    !Number.isFinite(expectedPaise) ||
    expectedPaise <= 0 ||
    payment.amount !== expectedPaise ||
    order.amount !== expectedPaise
  ) {
    return { valid: false, reason: 'Payment amount mismatch.' };
  }
  if (!['authorized', 'captured'].includes(payment.status)) {
    return { valid: false, reason: `Unexpected payment status: ${payment.status}` };
  }

  return { valid: true, verifiedAmountInr: payment.amount / 100, currency: payment.currency };
};

export const verifyBankAccountWithGateway = async ({ accountNumber, ifsc, orgName }) => {
  if (process.env.MOCK_BANK_VERIFICATION === 'true' && process.env.NODE_ENV !== 'production') {
    return { valid: true, mocked: true, status: 'mock_verified' };
  }

  const keyId = (process.env.RAZORPAYX_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAYX_KEY_SECRET || '').trim();
  const sourceAccountNumber = (process.env.RAZORPAYX_ACCOUNT_NUMBER || '').trim();

  if (!keyId || !keySecret || !sourceAccountNumber) {
    const err = new Error(
      'Live bank verification requires dedicated RazorpayX credentials and source account.'
    );
    err.status = 503;
    throw err;
  }

  const razorpayX = new Razorpay({ key_id: keyId, key_secret: keySecret });
  if (typeof razorpayX.accounts?.validate === 'function') {
    const response = await razorpayBreaker.exec(() =>
      withTimeout(
        () =>
          razorpayX.accounts.validate({
            account_number: accountNumber,
            ifsc,
            name: orgName || 'Beneficiary Name'
          }),
        RAZORPAY_TIMEOUT_MS,
        'razorpayx.accounts.validate'
      )
    );
    return { valid: response?.status === 'active' };
  }

  const err = new Error('RazorpayX fund account validation endpoint not yet wired.');
  err.status = 503;
  throw err;
};
