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

const TRANSIENT_ERROR_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND']);

/**
 * @param {unknown} err
 * @returns {number | string | undefined}
 */
const extractErrorStatus = (err) => {
  if (!err || typeof err !== 'object') return undefined;
  const e = /** @type {{ statusCode?: number | string | null, status?: number | string | null, error?: { code?: number | string } | null }} */ (
    err
  );
  if (e.statusCode != null) return e.statusCode;
  if (e.status != null) return e.status;
  return e.error && typeof e.error === 'object' ? e.error.code : undefined;
};

/**
 * @param {unknown} err
 * @returns {boolean}
 */
const isTransientGatewayError = (err) => {
  const status = extractErrorStatus(err);
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  const code = err && typeof err === 'object' ? /** @type {{ code?: unknown }} */ (err).code : undefined;
  return typeof code === 'string' && TRANSIENT_ERROR_CODES.has(code);
};

/**
 * Guarded payment stub for isolated load tests only.
 * Throws hard if enabled in production (`NODE_ENV=production` or `VERCEL_ENV=production`).
 * @returns {boolean}
 */
export const isRazorpayStubEnabled = () => {
  if (process.env.RAZORPAY_STUB_MODE !== 'true') return false;
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
    throw new Error('RAZORPAY_STUB_MODE is forbidden in production.');
  }
  return true;
};

/** @returns {boolean} */
export const isPaymentGatewayAvailable = () =>
  Boolean(getRazorpayClient()) || isRazorpayStubEnabled();

/**
 * @param {Parameters<Razorpay['orders']['create']>[0]} orderParams
 */
export const createRazorpayOrder = async (orderParams) => {
  if (isRazorpayStubEnabled()) {
    const receipt = 'receipt' in orderParams ? orderParams.receipt : undefined;
    return {
      id: `order_stub_${crypto.randomBytes(8).toString('hex')}`,
      entity: 'order',
      amount: orderParams.amount,
      currency: orderParams.currency,
      receipt,
      status: 'created',
      stubbed: true
    };
  }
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
 * @param {number | string} amountInr
 * @returns {number | null}
 */
const parsePositiveMinorUnits = (amountInr) => {
  try {
    const minor = toMinorUnits(amountInr);
    return minor > 0 ? minor : null;
  } catch {
    return null;
  }
};

/**
 * @param {{ order_id?: unknown, currency?: unknown }} payment
 * @param {{ id?: unknown, currency?: unknown }} order
 * @param {string} orderId
 * @returns {{ valid: false, reason: string } | null}
 */
const validateOrderAndCurrency = (payment, order, orderId) => {
  if (payment.order_id !== orderId || order.id !== orderId) {
    return { valid: false, reason: 'Payment order mismatch.' };
  }
  const supportedCurrency = getOrgConfig().currency;
  if (payment.currency !== supportedCurrency || order.currency !== supportedCurrency) {
    return { valid: false, reason: 'Unsupported payment currency.' };
  }
  return null;
};

/**
 * @param {{ amount?: unknown, status?: string }} payment
 * @param {{ amount?: unknown }} order
 * @param {number | string} expectedAmountInr
 * @returns {{ valid: false, reason: string } | null}
 */
const validateAmountAndStatus = (payment, order, expectedAmountInr) => {
  const expectedPaise = parsePositiveMinorUnits(expectedAmountInr);
  if (expectedPaise === null || payment.amount !== expectedPaise || order.amount !== expectedPaise) {
    return { valid: false, reason: 'Payment amount mismatch.' };
  }
  if (!payment.status || !['authorized', 'captured'].includes(payment.status)) {
    return { valid: false, reason: `Unexpected payment status: ${payment.status}` };
  }
  return null;
};

/**
 * @param {{ orderId: string, paymentId: string, expectedAmountInr: number | string }} params
 */
export const reconcilePaymentWithGateway = async ({ orderId, paymentId, expectedAmountInr }) => {
  if (isRazorpayStubEnabled()) {
    const expectedPaise = parsePositiveMinorUnits(expectedAmountInr);
    if (expectedPaise === null) {
      return { valid: false, reason: 'Payment amount mismatch.' };
    }
    return {
      valid: true,
      verifiedAmountInr: expectedPaise / 100,
      currency: getOrgConfig().currency,
      stubbed: true
    };
  }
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
  const identityError = validateOrderAndCurrency(payment, order, orderId);
  if (identityError) return identityError;

  const amountError = validateAmountAndStatus(payment, order, expectedAmountInr);
  if (amountError) return amountError;

  return { valid: true, verifiedAmountInr: Number(payment.amount) / 100, currency: payment.currency };
};

/**
 * @returns {{ keyId: string, keySecret: string, sourceAccountNumber: string } | null}
 */
const getRazorpayXConfig = () => {
  const keyId = (process.env.RAZORPAYX_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAYX_KEY_SECRET || '').trim();
  const sourceAccountNumber = (process.env.RAZORPAYX_ACCOUNT_NUMBER || '').trim();
  if (!keyId || !keySecret || !sourceAccountNumber) return null;
  return { keyId, keySecret, sourceAccountNumber };
};

/**
 * @param {Razorpay} razorpayX
 * @param {{ accountNumber: string, ifsc: string, orgName?: string }} params
 */
const validateBankWithRazorpayX = async (razorpayX, { accountNumber, ifsc, orgName }) => {
  const accountsApi =
    /** @type {{ validate?: (params: { account_number: string, ifsc: string, name: string }) => Promise<{ status?: string }> } | undefined} */ (
      /** @type {unknown} */ (razorpayX.accounts)
    );
  if (!accountsApi || typeof accountsApi.validate !== 'function') {
    throw createHttpError('RazorpayX fund account validation endpoint not yet wired.', 503);
  }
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
  return { valid: Boolean(response && response.status === 'active') };
};

/**
 * @param {{ accountNumber: string, ifsc: string, orgName?: string }} params
 */
export const verifyBankAccountWithGateway = async ({ accountNumber, ifsc, orgName }) => {
  if (process.env.MOCK_BANK_VERIFICATION === 'true' && process.env.NODE_ENV !== 'production') {
    return { valid: true, mocked: true, status: 'mock_verified' };
  }

  const config = getRazorpayXConfig();
  if (!config) {
    throw createHttpError(
      'Live bank verification requires dedicated RazorpayX credentials and source account.',
      503
    );
  }

  const razorpayX = new Razorpay({ key_id: config.keyId, key_secret: config.keySecret });
  return validateBankWithRazorpayX(razorpayX, { accountNumber, ifsc, orgName });
};
