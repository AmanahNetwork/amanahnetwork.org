import Razorpay from 'razorpay';
import { withTimeout } from './resilience.js';

/**
 * @param {string} message
 * @param {number} status
 * @returns {Error & { status: number }}
 */
const createHttpError = (message, status) => Object.assign(new Error(message), { status });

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
 * @param {{
 *   razorpayX: Razorpay,
 *   accountNumber: string,
 *   ifsc: string,
 *   orgName?: string,
 *   breaker: import('./resilience.js').CircuitBreaker,
 *   timeoutMs: number
 * }} params
 */
const validateBankWithRazorpayX = async ({
  razorpayX,
  accountNumber,
  ifsc,
  orgName,
  breaker,
  timeoutMs
}) => {
  const accountsApi =
    /** @type {{ validate?: (params: { account_number: string, ifsc: string, name: string }) => Promise<{ status?: string }> } | undefined} */ (
      /** @type {unknown} */ (razorpayX.accounts)
    );
  if (!accountsApi || typeof accountsApi.validate !== 'function') {
    throw createHttpError('RazorpayX fund account validation endpoint not yet wired.', 503);
  }
  const validateFn = accountsApi.validate.bind(accountsApi);
  const response = await breaker.exec(() =>
    withTimeout(
      () => validateFn({ account_number: accountNumber, ifsc, name: orgName || 'Beneficiary Name' }),
      timeoutMs,
      'razorpayx.accounts.validate'
    )
  );
  return { valid: Boolean(response && response.status === 'active') };
};

/**
 * @param {{
 *   accountNumber: string,
 *   ifsc: string,
 *   orgName?: string,
 *   breaker: import('./resilience.js').CircuitBreaker,
 *   timeoutMs: number
 * }} params
 */
export const verifyBankWithRazorpayX = async ({
  accountNumber,
  ifsc,
  orgName,
  breaker,
  timeoutMs
}) => {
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
  return validateBankWithRazorpayX({ razorpayX, accountNumber, ifsc, orgName, breaker, timeoutMs });
};
