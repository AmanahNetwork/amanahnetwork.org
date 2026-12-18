import express from 'express';
import { body, validationResult } from 'express-validator';
import User from '../models/User.js';
import Donation from '../models/Donation.js';
import { connectDB } from '../config/db.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress, validatePhoneNumber } from '../utils/security.js';
import { botProtection } from '../middleware/security.js';
import { apiLimiter, paymentLimiter } from '../middleware/rateLimiters.js';
import {
  getRazorpayClient,
  reconcilePaymentWithGateway,
  verifyBankAccountWithGateway,
  verifyPaymentSignature
} from '../services/paymentService.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { sendDonationEmail } from '../services/mailService.js';

const router = express.Router();

router.post('/api/payment/create-order', paymentLimiter, botProtection, async (req, res) => {
  const { amount, donorEmail, donorName, mobileNumber } = req.body;
  if (!amount || !donorEmail || !donorName || !mobileNumber) {
    return res.status(400).json({ error: 'Missing required donation details' });
  }

  if (String(donorName).trim().length > 25) {
    return res.status(400).json({ error: 'Donor name cannot exceed 25 characters.' });
  }

  const emailCheck = validateEmailAddress(donorEmail);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }
  const phoneCheck = validatePhoneNumber(mobileNumber);
  if (!phoneCheck.valid) {
    return res.status(400).json({ error: phoneCheck.error });
  }

  const numericAmount = Number(amount);
  if (isNaN(numericAmount) || numericAmount <= 0 || !Number.isFinite(numericAmount)) {
    return res.status(400).json({ error: 'Donation amount must be a positive number.' });
  }

  const razorpay = getRazorpayClient();
  if (!razorpay) {
    return res.status(503).json({ error: 'Payment gateway is not configured.' });
  }

  try {
    await connectDB();
    let userExists = await User.findOne({ email: emailCheck.email });
    if (!userExists) {
      const nameParts = String(donorName).trim().split(' ');
      const firstName = nameParts[0] || String(donorName).trim();
      const lastName = nameParts.slice(1).join(' ') || 'Donor';
      userExists = new User({
        firstName,
        lastName,
        email: emailCheck.email,
        mobileNumber: phoneCheck.phone,
        role: 'DONOR',
        isVerified: true
      });
      await userExists.save();
    }

    const order = await razorpay.orders.create({
      amount: Math.round(numericAmount * 100),
      currency: 'INR',
      receipt: `receipt_${Date.now()}`
    });
    return res.status(200).json(order);
  } catch (error) {
    console.error('Payment Creation Error:', error);
    return res.status(500).json({ error: 'Failed to create payment order.' });
  }
});

router.post('/api/payment/verify', paymentLimiter, async (req, res) => {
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

    // 1. Verify Razorpay HMAC signature with timing-safe comparison before DB/gateway calls
    const signatureValid = verifyPaymentSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature
    });
    if (!signatureValid) {
      console.warn('HMAC Signature mismatch for payment:', razorpay_payment_id);
      return res.status(400).json({ error: 'Invalid payment signature.' });
    }

    // 2. Reconcile amount, currency, and order_id with Razorpay's API
    const reconciliation = await reconcilePaymentWithGateway({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      expectedAmountInr: amount
    });
    if (!reconciliation.valid) {
      console.warn('Payment reconciliation failed:', reconciliation.reason);
      return res.status(400).json({ error: reconciliation.reason || 'Payment reconciliation failed.' });
    }

    await connectDB();

    // 3. Idempotency check
    const existing = await Donation.findOne({ paymentId: razorpay_payment_id });
    if (existing) {
      return res.status(200).json({ status: 'success', message: 'Payment already verified and recorded.' });
    }

    // 4. Save donation and ledger entry
    const sanitizedDonorName = String(donorName || 'Valued Donor').trim().slice(0, 25);
    const newDonation = new Donation({
      donorEmail,
      donorName: sanitizedDonorName,
      mobileNumber,
      amount: reconciliation.verifiedAmountInr,
      currency: reconciliation.currency,
      projectTitle: projectTitle || 'General Donation',
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      status: 'SUCCESS'
    });

    await newDonation.save();
    await createLedgerEntry('RECEIVED', sanitizedDonorName, reconciliation.verifiedAmountInr, razorpay_payment_id, null);

    await recordAudit({
      req,
      action: 'DONATION_VERIFIED',
      actorEmail: donorEmail,
      targetResource: razorpay_payment_id,
      status: 'SUCCESS',
      details: { amount: reconciliation.verifiedAmountInr, donorName: sanitizedDonorName, projectTitle }
    });

    await sendDonationEmail(donorEmail, sanitizedDonorName, reconciliation.verifiedAmountInr, razorpay_payment_id);

    return res.status(200).json({ status: 'success', message: 'Donation verified.' });
  } catch (error) {
    if (error.status === 503) {
      return res.status(503).json({ error: error.message });
    }
    console.error('Payment Verification Error:', error);
    if (error.code === 11000 || (error.message && error.message.includes('duplicate key'))) {
      return res.status(200).json({ status: 'success', message: 'Donation verified and recorded.' });
    }
    return res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
});

router.post(
  '/api/verify-bank',
  apiLimiter,
  [
    body('accountNumber').isLength({ min: 9, max: 18 }).isNumeric(),
    body('ifsc').isLength({ min: 11, max: 11 }).trim().escape()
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
      const statusCode = error.status === 503 ? 503 : 500;
      return res.status(statusCode).json({ error: error.message || 'Verification service unavailable' });
    }
  }
);

export default router;
