import crypto from 'crypto';
import Razorpay from 'razorpay';
import { safeCompare } from '../utils/security.js';

export const getRazorpayClient = () => {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) return null;
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret
  });
};

export const verifyPaymentSignature = ({ orderId, paymentId, signature }) => {
  const rzpSecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!rzpSecret) {
    const err = new Error('Payment verification service is not configured.');
    err.status = 503;
    throw err;
  }
  if (!orderId || !paymentId || !signature) {
    return false;
  }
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

  const [payment, order] = await Promise.all([
    razorpay.payments.fetch(paymentId),
    razorpay.orders.fetch(orderId)
  ]);

  if (!payment || !order) {
    return { valid: false, reason: 'Unable to fetch payment or order from Razorpay.' };
  }

  if (payment.order_id !== orderId || order.id !== orderId) {
    return { valid: false, reason: 'Payment order mismatch.' };
  }

  if (payment.currency !== 'INR' || order.currency !== 'INR') {
    return { valid: false, reason: 'Unsupported payment currency.' };
  }

  const expectedPaise = Math.round(Number(expectedAmountInr) * 100);
  if (!Number.isFinite(expectedPaise) || expectedPaise <= 0 || payment.amount !== expectedPaise || order.amount !== expectedPaise) {
    return { valid: false, reason: 'Payment amount mismatch.' };
  }

  if (!['authorized', 'captured'].includes(payment.status)) {
    return { valid: false, reason: `Unexpected payment status: ${payment.status}` };
  }

  return {
    valid: true,
    verifiedAmountInr: payment.amount / 100,
    currency: payment.currency
  };
};

export const verifyBankAccountWithGateway = async ({ accountNumber, ifsc, orgName }) => {
  // Strictly disallow mock bank verification in production
  if (process.env.MOCK_BANK_VERIFICATION === 'true' && process.env.NODE_ENV !== 'production') {
    return { valid: true, mocked: true };
  }

  const razorpay = getRazorpayClient();
  if (!razorpay) {
    const err = new Error('Bank verification service is not configured.');
    err.status = 503;
    throw err;
  }

  // Note: razorpay@2.9.6 does not expose razorpay.accounts.validate().
  // Support it if injected/upgraded, otherwise attempt RazorpayX fund_accounts/validations if available.
  if (typeof razorpay.accounts?.validate === 'function') {
    const response = await razorpay.accounts.validate({
      account_number: accountNumber,
      ifsc,
      name: orgName || 'Beneficiary Name'
    });
    return { valid: response?.status === 'active' };
  }

  const err = new Error('Live bank account validation requires RazorpayX Fund Account Validation API.');
  err.status = 503;
  throw err;
};
