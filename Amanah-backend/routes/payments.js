import express from 'express';
import {
  consumeDonorVerificationToken,
  isDonorTokenRequired
} from '../services/donorVerificationService.js';
import {
  buildOrderReceipt,
  clearPendingDonation,
  findIdempotentOrder,
  getPublicOrderStatus,
  recordPendingDonation
} from './paymentHelpers.js';
import {
  handleVerifyError,
  parseVerifyPayload,
  recordVerifiedDonation,
  sanitizeDonationMetadata,
  sendReceiptBestEffort
} from './paymentVerifyHelpers.js';
import Donation from '../models/Donation.js';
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
  verifyBankAccountWithGateway
} from '../services/paymentService.js';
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
  const { currency, safeName, safeTitle, orderPayload } = buildOrderInput(body, donorEmail, mobileNumber, idempotencyKey);
  const order = await createRazorpayOrder(orderPayload);
  await recordPendingDonation({
    orderId: String(order?.id || ''), donorEmail, donorName: safeName, mobileNumber,
    projectTitle: safeTitle, amount: body.amount, currency, receipt: orderPayload.receipt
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

    const idemKey = req.headers['idempotency-key'];
    const replayed = await findIdempotentOrder({
      idempotencyKeyHeader: idemKey,
      donorEmail: emailCheck.email,
      amount: body.amount
    });
    if (replayed) return res.status(replayed.status).json(replayed.body);

    const tokenCheck = await enforceOptionalDonorToken(
      req,
      body.donorVerificationToken,
      emailCheck.email
    );
    if (!tokenCheck.ok) return res.status(403).json({ error: tokenCheck.error });

    if (!isPaymentGatewayAvailable())
      return res.status(503).json({ error: 'Payment gateway is not configured.' });

    try {
      const order = await createAndRecordOrder(body, emailCheck.email, phoneCheck.phone || body.mobileNumber, idemKey);
      return res.status(200).json(order);
    } catch (error) {
      logger.error({ err: error instanceof Error ? error.message : error }, 'Payment creation error');
      return res.status(500).json({ error: 'Failed to create payment order.' });
    }
  }
);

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
