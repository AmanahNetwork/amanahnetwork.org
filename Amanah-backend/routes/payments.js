import express from 'express';
import mongoose from 'mongoose';
import { body, validationResult } from 'express-validator';
import Donation from '../models/Donation.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress, validatePhoneNumber } from '../utils/security.js';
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
import { toMinorUnits } from '../utils/money.js';
import logger from '../utils/logger.js';

const router = express.Router();

const MAX_DONOR_NAME_LENGTH = 100;
const MAX_PROJECT_TITLE_LENGTH = 120;

router.post('/api/payment/create-order', paymentLimiter, botProtection, async (req, res) => {
  const { amount, donorEmail, donorName, mobileNumber, projectTitle } = req.body || {};
  if (!amount || !donorEmail || !donorName || !mobileNumber) {
    return res.status(400).json({ error: 'Missing required donation details' });
  }

  const trimmedName = String(donorName).trim();
  if (!trimmedName || trimmedName.length > MAX_DONOR_NAME_LENGTH) {
    return res.status(400).json({
      error: `Donor name must be between 1 and ${MAX_DONOR_NAME_LENGTH} characters.`
    });
  }

  const emailCheck = validateEmailAddress(donorEmail);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }

  const phoneCheck = validatePhoneNumber(mobileNumber);
  if (!phoneCheck.valid) {
    return res.status(400).json({ error: phoneCheck.error });
  }

  const org = getOrgConfig();
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount < 1 || numericAmount > 10000000) {
    return res.status(400).json({ error: `Donation amount must be between ${org.currencySymbol}1 and ${org.currencySymbol}1,00,00,000.` });
  }

  const razorpay = getRazorpayClient();
  if (!razorpay) {
    return res.status(503).json({ error: 'Payment gateway is not configured.' });
  }

  try {
    const cleanProjectTitle = String(projectTitle || 'General Donation')
      .trim()
      .slice(0, MAX_PROJECT_TITLE_LENGTH);

    const order = await createRazorpayOrder({
      amount: Math.round(numericAmount * 100),
      currency: org.currency,
      receipt: `receipt_${Date.now()}`,
      notes: {
        donorEmail: emailCheck.email,
        projectTitle: cleanProjectTitle
      }
    });

    return res.status(200).json(order);
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Payment creation error');
    return res.status(500).json({ error: 'Failed to create payment order.' });
  }
});

router.post('/api/payment/verify', paymentLimiter, async (req, res) => {
  let session = null;
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      donorEmail,
      amount,
      donorName,
      mobileNumber,
      projectTitle
    } = req.body || {};

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing required payment verification parameters.' });
    }

    const signatureValid = verifyPaymentSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature
    });
    if (!signatureValid) {
      logger.warn({ paymentId: razorpay_payment_id }, 'HMAC signature mismatch for payment');
      return res.status(400).json({ error: 'Invalid payment signature.' });
    }

    const reconciliation = await reconcilePaymentWithGateway({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      expectedAmountInr: amount
    });
    if (!reconciliation.valid) {
      logger.warn({ reason: reconciliation.reason }, 'Payment reconciliation failed');
      return res.status(400).json({ error: reconciliation.reason || 'Payment reconciliation failed.' });
    }

    const donorEmailCheck = validateEmailAddress(donorEmail);
    if (!donorEmailCheck.valid) {
      return res.status(400).json({ error: donorEmailCheck.error });
    }
    const cleanDonorEmail = donorEmailCheck.email;

    await connectDB();

    const existing = await Donation.findOne({ paymentId: razorpay_payment_id });
    if (existing) {
      return res.status(200).json({ status: 'success', message: 'Payment already verified and recorded.' });
    }

    const sanitizedDonorName = String(donorName || 'Valued Donor').trim().slice(0, MAX_DONOR_NAME_LENGTH);
    const sanitizedMobile = mobileNumber ? String(mobileNumber).trim().slice(0, 20) : '';
    const sanitizedProjectTitle = String(projectTitle || 'General Donation')
      .trim()
      .slice(0, MAX_PROJECT_TITLE_LENGTH);

    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const newDonation = new Donation({
        donorEmail: cleanDonorEmail,
        donorName: sanitizedDonorName,
        mobileNumber: sanitizedMobile,
        amount: reconciliation.verifiedAmountInr,
        currency: reconciliation.currency,
        projectTitle: sanitizedProjectTitle,
        orderId: razorpay_order_id,
        paymentId: razorpay_payment_id,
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
        sanitizedDonorName,
        reconciliation.verifiedAmountInr,
        razorpay_payment_id,
        session
      );
    });

    await recordAudit({
      req,
      action: 'DONATION_VERIFIED',
      actorEmail: cleanDonorEmail,
      targetResource: razorpay_payment_id,
      status: 'SUCCESS',
      details: {
        amount: reconciliation.verifiedAmountInr,
        donorName: sanitizedDonorName,
        projectTitle: sanitizedProjectTitle
      }
    });

    try {
      await sendDonationEmail(
        cleanDonorEmail,
        sanitizedDonorName,
        reconciliation.verifiedAmountInr,
        razorpay_payment_id
      );
    } catch (mailErr) {
      logger.error({ err: mailErr?.message || mailErr }, 'Donation receipt email warning');
    }

    return res.status(200).json({ status: 'success', message: 'Donation verified.' });
  } catch (error) {
    if (error?.status === 503) {
      return res.status(503).json({ error: error.message });
    }
    logger.error({ err: error?.message || error }, 'Payment verification error');
    if (error?.code === 11000 || (error?.message && error.message.includes('duplicate key'))) {
      return res.status(200).json({ status: 'success', message: 'Donation verified and recorded.' });
    }
    const isProd = process.env.NODE_ENV === 'production';
    return res.status(500).json({ error: isProd ? 'Internal Server Error' : error?.message || 'Internal Server Error' });
  } finally {
    if (session) await session.endSession();
  }
});

router.post(
  '/api/verify-bank',
  apiLimiter,
  [
    body('accountNumber').isLength({ min: 9, max: 18 }).isNumeric(),
    body('ifsc').matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/).trim().escape()
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
    const { accountNumber, ifsc, orgName } = req.body;

    try {
      const verification = await verifyBankAccountWithGateway({ accountNumber, ifsc, orgName });
      if (verification.valid) {
        return res.status(200).json({ valid: true });
      }
      return res.status(400).json({ valid: false });
    } catch (error) {
      const statusCode = error?.status === 503 ? 503 : 500;
      const isProd = process.env.NODE_ENV === 'production';
      return res.status(statusCode).json({
        error: isProd ? 'Verification service unavailable' : error?.message || 'Verification service unavailable'
      });
    }
  }
);

export default router;