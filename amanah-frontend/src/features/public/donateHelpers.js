import { validateEmailAddress, validatePhoneNumber } from '../../utils/validation';

export const createIdempotencyKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;

export const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

/**
 * @param {{
 *   donorName: string;
 *   donorEmail: string;
 *   isEmailVerified: boolean;
 *   mobileNumber: string;
 *   amount: string;
 * }} input
 * @returns {string | null}
 */
export function validateDonationInput({
  donorName,
  donorEmail,
  isEmailVerified,
  mobileNumber,
  amount
}) {
  if (!donorName.trim()) return 'Please enter your full name.';
  if (donorName.trim().length > 100) return 'Full Name cannot exceed 100 characters.';
  const emailCheck = validateEmailAddress(donorEmail);
  if (!emailCheck.valid) return emailCheck.error || 'Invalid email address.';
  if (!isEmailVerified) {
    return 'Please verify your email address via OTP before proceeding.';
  }
  const phoneCheck = validatePhoneNumber(mobileNumber);
  if (!phoneCheck.valid) return phoneCheck.error || 'Invalid phone number.';
  if (Number(amount) <= 0) return 'Please enter a valid donation amount.';
  return null;
}

/**
 * @param {import('../../types/domain').ApiErrorShape} apiErr
 * @param {string | undefined} paymentId
 * @returns {{ type: string; text: string }}
 */
export function getPaymentVerifyErrorMessage(apiErr, paymentId) {
  const status = apiErr?.response?.status ?? 0;
  const isRecoverable = !apiErr?.response || status >= 500 || apiErr?.code === 'ECONNABORTED';
  if (isRecoverable && paymentId) {
    return {
      type: 'success',
      text: `Payment received (${paymentId}) — confirmation is pending. Please do NOT pay again; our webhook will reconcile and email your receipt shortly.`
    };
  }
  return {
    type: 'error',
    text: `Verification error: ${apiErr?.response?.data?.error || apiErr?.message || 'Verification error.'}`
  };
}

/**
 * @param {unknown} err
 * @param {string} fallback
 * @returns {string}
 */
export function extractDonateError(err, fallback) {
  const apiErr = /** @type {import('../../types/domain').ApiErrorShape} */ (err);
  return apiErr?.response?.data?.error || apiErr?.message || fallback;
}

/**
 * @param {{
 *   amount: number;
 *   donorEmail: string;
 *   mobileNumber: string;
 *   donorName: string;
 *   donorVerificationToken?: string;
 * }} details
 */
export function buildGeneralDonationPayload({ donorVerificationToken, ...details }) {
  return {
    ...details,
    projectTitle: 'General Donation',
    ...(donorVerificationToken ? { donorVerificationToken } : {})
  };
}

/**
 * @param {{
 *   response: import('../../types/domain').RazorpaySuccessResponse;
 *   amount: number;
 *   donorEmail: string;
 *   donorName: string;
 *   mobileNumber: string;
 * }} params
 */
export function buildPaymentVerifyPayload({ response, ...details }) {
  return {
    razorpay_order_id: response.razorpay_order_id,
    razorpay_payment_id: response.razorpay_payment_id,
    razorpay_signature: response.razorpay_signature,
    ...details,
    projectTitle: 'General Donation'
  };
}

/** @param {string} storagePrefix */
const pendingOrderKey = (storagePrefix) => `${storagePrefix || 'org_portal'}_pending_order_id`;

/** @param {string} storagePrefix @param {string} orderId */
export function savePendingOrderId(storagePrefix, orderId) {
  try {
    if (orderId) sessionStorage.setItem(pendingOrderKey(storagePrefix), orderId);
  } catch {
    // Ignore storage errors in restricted/private browsers.
  }
}

/** @param {string} storagePrefix @returns {string} */
export function readPendingOrderId(storagePrefix) {
  try {
    return sessionStorage.getItem(pendingOrderKey(storagePrefix)) || '';
  } catch {
    return '';
  }
}

/** @param {string} storagePrefix */
export function clearPendingOrderId(storagePrefix) {
  try {
    sessionStorage.removeItem(pendingOrderKey(storagePrefix));
  } catch {
    // Ignore storage errors in restricted/private browsers.
  }
}
