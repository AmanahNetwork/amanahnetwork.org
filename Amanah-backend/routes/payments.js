import express from 'express';
import crypto from 'crypto';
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
  getRazorpayClient,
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

const sanitizeDonationMetadata = ({ donorName, mobileNumber, projectTitle }) => ({
  donorName: String(donorName || 'Valued Donor')
    .trim()
    .slice(0, MAX_DONOR_NAME_LENGTH),
  mobileNumber: mobileNumber ? String(mobileNumber).trim().slice(0, 20) : '',
  projectTitle: String(projectTitle || 'General Donation')
    .trim()
    .slice(0, MAX_PROJECT_TITLE_LENGTH)
});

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
      const newDonation = new Donation({
        donorEmail: cleanDonorEmail,
        donorName: metadata.donorName,
        mobileNumber: metadata.mobileNumber,
        amount: reconciliation.verifiedAmountInr,
        currency: reconciliation.currency,
        projectTitle: metadata.projectTitle,
        orderId,
        paymentId,
        status: 'SUCCESS'
      });
      await newDonation.save({ session });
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

const sendReceiptBestEffort = async (email, name, amount, paymentId) => {
  try {
    await sendDonationEmail(email, name, amount, paymentId);
  } catch (mailErr) {
    logger.error({ err: mailErr?.message || mailErr }, 'Donation receipt email warning');
  }
};

const isDuplicateKeyError = (error, msg) => error?.code === 11000 || msg.includes('duplicate key');

const handleVerifyError = (res, error) => {
  if (error?.status === 503) return res.status(503).json({ error: error.message });
  const msg = error?.message || '';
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

const buildOrderReceipt = (idempotencyKeyHeader) => {
  const raw = typeof idempotencyKeyHeader === 'string' ? idempotencyKeyHeader.trim() : '';
  if (raw.length >= 8 && raw.length <= 128) {
    const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
    return `rcpt_${hash}`;
  }
  return `receipt_${Date.now()}`;
};

router.post(
  '/api/payment/create-order',
  paymentLimiter,
  botProtection,
  validateBody(createOrderSchema),
  async (req, res) => {
    const { amount, donorEmail, donorName, mobileNumber, projectTitle } = req.validatedBody;
    const emailCheck = validateEmailAddress(donorEmail);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

    const phoneCheck = validatePhoneNumber(mobileNumber);
    if (!phoneCheck.valid) return res.status(400).json({ error: phoneCheck.error });

    if (!getRazorpayClient())
      return res.status(503).json({ error: 'Payment gateway is not configured.' });

    try {
      const order = await createRazorpayOrder({
        amount: toMinorUnits(amount),
        currency: getOrgConfig().currency,
        receipt: buildOrderReceipt(req.headers['idempotency-key']),
        notes: {
          donorEmail: emailCheck.email,
          donorName: donorName.slice(0, MAX_DONOR_NAME_LENGTH),
          projectTitle: projectTitle.slice(0, MAX_PROJECT_TITLE_LENGTH)
        }
      });
      return res.status(200).json(order);
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Payment creation error');
      return res.status(500).json({ error: 'Failed to create payment order.' });
    }
  }
);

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
      const { donorEmail, amount, donorName, mobileNumber, projectTitle } = req.validatedBody;

    const reconciliation = await reconcilePaymentWithGateway({
      orderId,
      paymentId,
      expectedAmountInr: amount
    });
    if (!reconciliation.valid) {
      logger.warn({ reason: reconciliation.reason }, 'Payment reconciliation failed');
      return res
        .status(400)
        .json({ error: reconciliation.reason || 'Payment reconciliation failed.' });
    }

    const donorEmailCheck = validateEmailAddress(donorEmail);
    if (!donorEmailCheck.valid) return res.status(400).json({ error: donorEmailCheck.error });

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
      reconciliation,
      orderId,
      paymentId
    });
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
  const { accountNumber, ifsc, orgName } = req.validatedBody;
  try {
    const verification = await verifyBankAccountWithGateway({ accountNumber, ifsc, orgName });
    return res.status(verification.valid ? 200 : 400).json({ valid: Boolean(verification.valid) });
  } catch (error) {
    const statusCode = error?.status === 503 ? 503 : 500;
    const msg =
      process.env.NODE_ENV === 'production'
        ? 'Verification service unavailable'
        : error?.message || 'Verification service unavailable';
    return res.status(statusCode).json({ error: msg });
  }
});

export default router;
