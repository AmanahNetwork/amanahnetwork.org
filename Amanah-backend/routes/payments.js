import express from 'express';
import {
  consumeDonorVerificationToken,
  isDonorTokenRequired
} from '../services/donorVerificationService.js';
import {
  buildOrderReceipt,
  clearPendingDonation,
  getPublicOrderStatus,
  recordPendingDonation
} from './paymentHelpers.js';
import mongoose from 'mongoose';
import Donation from '../models/Donation.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { createOrderSchema, verifyBankSchema, verifyPaymentSchema } from '../config/schemas.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress, validatePhoneNumber } from '../utils/security.js';
import { toMinorUnits } from '../utils/money.js';
import { botProtection } from '../middleware/security.js';
import { apiLimiter, paymentLimiter } from '../middleware/rateLimiters.js';
import {
  createRazorpayOrder,
  isPaymentGatewayAvailable,
  reconcilePaymentWithGateway,
  verifyBankAccountWithGateway,
  verifyPaymentSignature
} from '../services/paymentService.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { sendDonationEmail } from '../services/mailService.js';
import logger from '../utils/logger.js';

const router = express.Router();
const MAX_DONOR_NAME_LENGTH = 100;
const MAX_PROJECT_TITLE_LENGTH = 120;

/**
 * @typedef {{
 *   amount: number,
 *   donorEmail: string,
 *   donorName: string,
 *   mobileNumber: string,
 *   projectTitle: string,
 *   donorVerificationToken?: string
 * }} CreateOrderBody
 *
 * @typedef {{
 *   donorEmail?: string,
 *   amount?: number,
 *   donorName?: string,
 *   mobileNumber?: string,
 *   projectTitle?: string
 * }} VerifyPaymentBody
 */

/** @param {{ donorName?: unknown, mobileNumber?: unknown, projectTitle?: unknown }} input */
const sanitizeDonationMetadata = ({ donorName, mobileNumber, projectTitle }) => ({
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
const recordVerifiedDonation = async ({
  cleanDonorEmail,
  metadata,
  reconciliation,
  orderId,
  paymentId
}) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await new Donation({
        donorEmail: cleanDonorEmail,
        donorName: metadata.donorName,
        mobileNumber: metadata.mobileNumber,
        amount: reconciliation.verifiedAmountInr,
        currency: reconciliation.currency,
        projectTitle: metadata.projectTitle,
        orderId,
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
const sendReceiptBestEffort = async (email, name, amount, paymentId) => {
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
const handleVerifyError = (res, error) => {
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

router.get('/api/payment/order-status/:orderId', apiLimiter, getPublicOrderStatus);

/**
 * @param {HttpRequest} req
 * @param {string | undefined} bodyToken
 * @param {string} donorEmail
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
const enforceOptionalDonorToken = async (req, bodyToken, donorEmail) => {
  const suppliedToken = bodyToken || req.headers['x-donor-verification-token'] || '';
  if (!isDonorTokenRequired() && !suppliedToken) return { ok: true };
  await connectDB();
  return consumeDonorVerificationToken(suppliedToken, donorEmail);
};

/**
 * @param {CreateOrderBody} body
 * @param {string} donorEmail
 * @param {string} mobileNumber
 * @param {unknown} idempotencyKey
 */
const buildOrderInput = (body, donorEmail, mobileNumber, idempotencyKey) => {
  const currency = getOrgConfig().currency;
  const safeName = body.donorName.slice(0, MAX_DONOR_NAME_LENGTH);
  const safeTitle = body.projectTitle.slice(0, MAX_PROJECT_TITLE_LENGTH);
  return {
    currency,
    safeName,
    safeTitle,
    mobileNumber,
    orderPayload: {
      amount: /** @type {number} */ (toMinorUnits(body.amount)),
      currency,
      receipt: buildOrderReceipt(idempotencyKey),
      notes: { donorEmail, donorName: safeName, projectTitle: safeTitle }
    }
  };
};

/**
 * @param {CreateOrderBody} body
 * @param {string} donorEmail
 * @param {string} mobileNumber
 * @param {unknown} idempotencyKey
 */
const createAndRecordOrder = async (body, donorEmail, mobileNumber, idempotencyKey) => {
  const prepared = buildOrderInput(body, donorEmail, mobileNumber, idempotencyKey);
  const order = await createRazorpayOrder(prepared.orderPayload);
  await recordPendingDonation({
    orderId: String(order?.id || ''),
    donorEmail,
    donorName: prepared.safeName,
    mobileNumber: prepared.mobileNumber,
    projectTitle: prepared.safeTitle,
    amount: body.amount,
    currency: prepared.currency
  });
  return order;
};

router.post(
  '/api/payment/create-order',
  paymentLimiter,
  botProtection,
  validateBody(createOrderSchema),
  async (req, res) => {
    const body = /** @type {CreateOrderBody} */ (req.validatedBody);
    const emailCheck = validateEmailAddress(body.donorEmail);
    if (!emailCheck.valid || !emailCheck.email)
      return res.status(400).json({ error: emailCheck.error });

    const phoneCheck = validatePhoneNumber(body.mobileNumber);
    if (!phoneCheck.valid) return res.status(400).json({ error: phoneCheck.error });

    const tokenCheck = await enforceOptionalDonorToken(
      req,
      body.donorVerificationToken,
      emailCheck.email
    );
    if (!tokenCheck.ok) return res.status(403).json({ error: tokenCheck.error });

    if (!isPaymentGatewayAvailable())
      return res.status(503).json({ error: 'Payment gateway is not configured.' });

    try {
      const order = await createAndRecordOrder(
        body,
        emailCheck.email,
        phoneCheck.phone || body.mobileNumber,
        req.headers['idempotency-key']
      );
      return res.status(200).json(order);
    } catch (error) {
      logger.error({ err: error instanceof Error ? error.message : error }, 'Payment creation error');
      return res.status(500).json({ error: 'Failed to create payment order.' });
    }
  }
);

/**
 * @param {Record<string, unknown>} [body]
 * @returns {{ ok: true, orderId: string, paymentId: string } | { ok: false, error: string }}
 */
const parseVerifyPayload = (body = {}) => {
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

router.post(
  '/api/payment/verify',
  paymentLimiter,
  validateBody(verifyPaymentSchema),
  async (req, res) => {
    try {
      const parsed = parseVerifyPayload(req.validatedBody);
      if (!parsed.ok) return res.status(400).json({ error: parsed.error });
      const { orderId, paymentId } = parsed;
      const { donorEmail, amount, donorName, mobileNumber, projectTitle } =
        /** @type {VerifyPaymentBody} */ (req.validatedBody);

      const reconciliation = await reconcilePaymentWithGateway({
        orderId,
        paymentId,
        expectedAmountInr: amount ?? 0
      });
      if (!reconciliation.valid || typeof reconciliation.verifiedAmountInr !== 'number') {
        logger.warn({ reason: reconciliation.reason }, 'Payment reconciliation failed');
        return res
          .status(400)
          .json({ error: reconciliation.reason || 'Payment reconciliation failed.' });
      }

      const donorEmailCheck = validateEmailAddress(donorEmail);
      if (!donorEmailCheck.valid || !donorEmailCheck.email)
        return res.status(400).json({ error: donorEmailCheck.error });

      await connectDB();
      if (await Donation.findOne({ paymentId: { $eq: paymentId } })) {
        return res
          .status(200)
          .json({ status: 'success', message: 'Payment already verified and recorded.' });
      }

      const metadata = sanitizeDonationMetadata({ donorName, mobileNumber, projectTitle });
      await recordVerifiedDonation({
        cleanDonorEmail: donorEmailCheck.email,
        metadata,
        reconciliation: {
          verifiedAmountInr: reconciliation.verifiedAmountInr,
          currency: String(reconciliation.currency)
        },
        orderId,
        paymentId
      });
      await clearPendingDonation(orderId);
      await recordAudit({
        req,
        action: 'DONATION_VERIFIED',
        actorEmail: donorEmailCheck.email,
        targetResource: paymentId,
        status: 'SUCCESS',
        details: {
          amount: reconciliation.verifiedAmountInr,
          donorName: metadata.donorName,
          projectTitle: metadata.projectTitle
        }
      });
      await sendReceiptBestEffort(
        donorEmailCheck.email,
        metadata.donorName,
        reconciliation.verifiedAmountInr,
        paymentId
      );
      return res.status(200).json({ status: 'success', message: 'Donation verified.' });
    } catch (error) {
      return handleVerifyError(res, error);
    }
  }
);

router.post('/api/verify-bank', apiLimiter, validateBody(verifyBankSchema), async (req, res) => {
  const { accountNumber, ifsc, orgName } =
    /** @type {{ accountNumber: string, ifsc: string, orgName?: string }} */ (req.validatedBody);
  try {
    const verification = await verifyBankAccountWithGateway({ accountNumber, ifsc, orgName });
    return res.status(verification.valid ? 200 : 400).json({ valid: Boolean(verification.valid) });
  } catch (error) {
    const errObj = /** @type {{ status?: number, message?: string } | null | undefined} */ (error);
    const statusCode = errObj?.status === 503 ? 503 : 500;
    const msg =
      process.env.NODE_ENV === 'production'
        ? 'Verification service unavailable'
        : errObj?.message || 'Verification service unavailable';
    return res.status(statusCode).json({ error: msg });
  }
});

export default router;
