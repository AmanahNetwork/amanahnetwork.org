import crypto from 'crypto';
import Razorpay from 'razorpay';
import { getOrgConfig } from '../config/orgConfig.js';
import { safeCompare } from '../utils/security.js';
import { toMinorUnits } from '../utils/money.js';
import { CircuitBreaker, withRetryJitter, withTimeout } from './resilience.js';

/** @type {Razorpay | null} */
let cachedClient = null;
let cachedKeyFingerprint = '';

const razorpayBreaker = new CircuitBreaker({
  name: 'razorpay',
  failureThreshold: 4,
  cooldownMs: 30000
});
const RAZORPAY_TIMEOUT_MS = 8000;

/**
 * @param {string} message
 * @param {number} status
 * @returns {Error & { status: number }}
 */
const createHttpError = (message, status) => {
  return Object.assign(new Error(message), { status });
};

/**
 * @param {unknown} err
 * @returns {boolean}
 */
const isTransientGatewayError = (err) => {
  const e = /** @type {{ statusCode?: unknown, status?: unknown, code?: unknown, error?: { code?: unknown } } | null} */ (
    err
  );
  const status = e?.statusCode ?? e?.status ?? e?.error?.code;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  return (
    typeof e?.code === 'string' &&
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND'].includes(e.code)
  );
};

/**
 * @param {Parameters<Razorpay['orders']['create']>[0]} orderParams
 */
export const createRazorpayOrder = async (orderParams) => {
  const razorpay = getRazorpayClient();
  if (!razorpay) {
    throw createHttpError('Payment gateway is not configured.', 503);
  }
  return razorpayBreaker.exec(() =>
    withTimeout(
      () => razorpay.orders.create(orderParams),
      RAZORPAY_TIMEOUT_MS,
      'razorpay.orders.create'
    )
  );
};

/**
 * @param {Parameters<Razorpay['payments']['all']>[0]} [queryParams]
 */
export const listRazorpayPayments = async (queryParams) => {
  const razorpay = getRazorpayClient();
  if (!razorpay) {
    throw createHttpError('Payment gateway is not configured.', 503);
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
  if (!keyId || !keySecret) {
    cachedClient = null;
    cachedKeyFingerprint = '';
    return null;
  }
  const fingerprint = `${keyId}:${keySecret}`;
  if (cachedClient && cachedKeyFingerprint === fingerprint) {
    return cachedClient;
  }
  cachedClient = new Razorpay({ key_id: keyId, key_secret: keySecret });
  cachedKeyFingerprint = fingerprint;
  return cachedClient;
};

/**
 * @param {{ orderId?: string, paymentId?: string, signature?: string }} params
 * @returns {boolean}
 */
export const verifyPaymentSignature = ({ orderId, paymentId, signature }) => {
  const rzpSecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!rzpSecret) {
    throw createHttpError('Payment verification service is not configured.', 503);
  }
  if (!orderId || !paymentId || !signature) return false;
  const generatedSignature = crypto
    .createHmac('sha256', rzpSecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return safeCompare(generatedSignature, signature);
};

/**
 * @param {{ orderId: string, paymentId: string, expectedAmountInr: number | string }} params
 */
export const reconcilePaymentWithGateway = async ({ orderId, paymentId, expectedAmountInr }) => {
  const razorpay = getRazorpayClient();
  if (!razorpay) {
    throw createHttpError('Payment gateway is not configured.', 503);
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

  let expectedPaise;
  try {
    expectedPaise = toMinorUnits(expectedAmountInr);
  } catch {
    return { valid: false, reason: 'Payment amount mismatch.' };
  }
  if (expectedPaise <= 0 || payment.amount !== expectedPaise || order.amount !== expectedPaise) {
    return { valid: false, reason: 'Payment amount mismatch.' };
  }
  if (!['authorized', 'captured'].includes(payment.status)) {
    return { valid: false, reason: `Unexpected payment status: ${payment.status}` };
  }

  return { valid: true, verifiedAmountInr: payment.amount / 100, currency: payment.currency };
};

/**
 * @param {{ accountNumber: string, ifsc: string, orgName?: string }} params
 */
export const verifyBankAccountWithGateway = async ({ accountNumber, ifsc, orgName }) => {
  if (process.env.MOCK_BANK_VERIFICATION === 'true' && process.env.NODE_ENV !== 'production') {
    return { valid: true, mocked: true, status: 'mock_verified' };
  }

  const keyId = (process.env.RAZORPAYX_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAYX_KEY_SECRET || '').trim();
  const sourceAccountNumber = (process.env.RAZORPAYX_ACCOUNT_NUMBER || '').trim();

  if (!keyId || !keySecret || !sourceAccountNumber) {
    throw createHttpError(
      'Live bank verification requires dedicated RazorpayX credentials and source account.',
      503
    );
  }

  const razorpayX = new Razorpay({ key_id: keyId, key_secret: keySecret });
  const accountsApi =
    /** @type {{ validate?: (params: { account_number: string, ifsc: string, name: string }) => Promise<{ status?: string }> } | undefined} */ (
      /** @type {unknown} */ (razorpayX.accounts)
    );
  if (typeof accountsApi?.validate === 'function') {
    const validateFn = accountsApi.validate.bind(accountsApi);
    const response = await razorpayBreaker.exec(() =>
      withTimeout(
        () =>
          validateFn({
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

  throw createHttpError('RazorpayX fund account validation endpoint not yet wired.', 503);
};
