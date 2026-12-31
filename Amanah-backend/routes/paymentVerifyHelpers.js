import mongoose from 'mongoose';
import Donation from '../models/Donation.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { toMinorUnits } from '../utils/money.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { sendDonationEmail } from '../services/mailService.js';
import { verifyPaymentSignature } from '../services/paymentService.js';
import logger from '../utils/logger.js';

const MAX_DONOR_NAME_LENGTH = 100;
const MAX_PROJECT_TITLE_LENGTH = 120;

/** @param {{ donorName?: unknown, mobileNumber?: unknown, projectTitle?: unknown }} input */
export const sanitizeDonationMetadata = ({ donorName, mobileNumber, projectTitle }) => ({
  donorName: String(donorName || 'Valued Donor').trim().slice(0, MAX_DONOR_NAME_LENGTH),
  mobileNumber: mobileNumber ? String(mobileNumber).trim().slice(0, 20) : '',
  projectTitle: String(projectTitle || 'General Donation').trim().slice(0, MAX_PROJECT_TITLE_LENGTH)
});

/**
 * @param {{
 *   cleanDonorEmail: string,
 *   metadata: { donorName: string, mobileNumber: string, projectTitle: string },
 *   reconciliation: { verifiedAmountInr: number, currency: string },
 *   orderId: string,
 *   paymentId: string
 * }} params
 */
export const recordVerifiedDonation = async ({
  cleanDonorEmail,
  metadata,
  reconciliation,
  orderId,
  paymentId
}) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const pending = await Donation.findOne(
        { orderId, paymentId: `pending:${orderId}` },
        { receipt: 1 }
      )
        .session(session)
        .lean();
      await new Donation({
        donorEmail: cleanDonorEmail,
        donorName: metadata.donorName,
        mobileNumber: metadata.mobileNumber,
        amount: reconciliation.verifiedAmountInr,
        currency: reconciliation.currency,
        projectTitle: metadata.projectTitle,
        orderId,
        ...(pending?.receipt ? { receipt: pending.receipt } : {}),
        paymentId,
        status: 'SUCCESS'
      }).save({ session });
      await TreasuryReserve.findOneAndUpdate(
        { _id: getOrgConfig().reserveId },
        {
          $inc: {
            balance: reconciliation.verifiedAmountInr,
            balanceMinor: toMinorUnits(reconciliation.verifiedAmountInr)
          }
        },
        { upsert: true, session }
      );
      await createLedgerEntry(
        'RECEIVED',
        metadata.donorName,
        reconciliation.verifiedAmountInr,
        paymentId,
        session
      );
    });
  } finally {
    await session.endSession();
  }
};

/**
 * @param {string} email
 * @param {string} name
 * @param {number} amount
 * @param {string} paymentId
 */
export const sendReceiptBestEffort = async (email, name, amount, paymentId) => {
  try {
    await sendDonationEmail(email, name, amount, paymentId);
  } catch (mailErr) {
    logger.error(
      { err: mailErr instanceof Error ? mailErr.message : mailErr },
      'Donation receipt email warning'
    );
  }
};

/** @param {unknown} error @param {string} msg */
const isDuplicateKeyError = (error, msg) =>
  Boolean(error && typeof error === 'object' && 'code' in error && error.code === 11000) ||
  msg.includes('duplicate key');

/** @param {HttpResponse} res @param {unknown} error */
export const handleVerifyError = (res, error) => {
  const errObj = /** @type {{ status?: number, message?: string } | null | undefined} */ (error);
  if (errObj?.status === 503) return res.status(503).json({ error: errObj.message });
  const msg = errObj?.message || '';
  logger.error({ err: msg || error }, 'Payment verification error');
  if (isDuplicateKeyError(error, msg)) {
    return res.status(200).json({ status: 'success', message: 'Donation verified and recorded.' });
  }
  const safeMsg =
    process.env.NODE_ENV === 'production'
      ? 'Internal Server Error'
      : msg || 'Internal Server Error';
  return res.status(500).json({ error: safeMsg });
};

/**
 * @param {Record<string, unknown>} [body]
 * @returns {{ ok: true, orderId: string, paymentId: string } | { ok: false, error: string }}
 */
export const parseVerifyPayload = (body = {}) => {
  const orderId = typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
  const paymentId =
    typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
  const signature =
    typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';
  if (!orderId || !paymentId || !signature)
    return { ok: false, error: 'Missing required payment verification parameters.' };
  if (!verifyPaymentSignature({ orderId, paymentId, signature })) {
    logger.warn({ paymentId }, 'HMAC signature mismatch for payment');
    return { ok: false, error: 'Invalid payment signature.' };
  }
  return { ok: true, orderId, paymentId };
};
