import express from 'express';
import mongoose from 'mongoose';
import { body, validationResult } from 'express-validator';
import adminAuth, { requirePermission } from '../middleware/adminAuth.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, maskAccountNumber, validateEmailAddress } from '../utils/security.js';
import { transferIpLimiter, transferUserLimiter } from '../middleware/rateLimiters.js';
import { verifyBankAccountWithGateway } from '../services/paymentService.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import logger from '../utils/logger.js';

export function createTransferRouter(secretTransferPath) {
  if (!secretTransferPath || typeof secretTransferPath !== 'string' || !secretTransferPath.startsWith('/')) {
    throw new Error('Invalid secretTransferPath provided to createTransferRouter');
  }

  const router = express.Router();

  router.get(secretTransferPath, adminAuth, requirePermission('TRANSFER'), (req, res) => {
    res.status(200).json({ message: 'Aid transfer gate operational. Use POST to execute fund transfers.' });
  });

  router.post(
    secretTransferPath,
    transferIpLimiter,
    adminAuth,
    requirePermission('TRANSFER'),
    transferUserLimiter,
    [
      body('email').optional().isEmail().normalizeEmail(),
      body('transferData.email').optional().isEmail().normalizeEmail(),
      body('transferData.accountNumber').isLength({ min: 9, max: 18 }).isNumeric(),
      body('transferData.ifscCode').matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/).withMessage('Invalid IFSC code format.'),
      body('transferData.address').optional().trim().isLength({ max: 300 }),
      body('transferData.ciaNumber').optional().trim().isLength({ max: 64 }),
      body('transferData.orgName').trim().notEmpty().isLength({ max: 150 }).escape(),
      body('transferData.amount').isFloat({ gt: 0 }).toFloat()
    ],
    async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const rawKey = req.headers['idempotency-key'] || req.body?.idempotencyKey || '';
      const idempotencyKey = String(rawKey).trim();
      if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
        return res.status(400).json({
          error: 'A valid Idempotency-Key header (8-128 characters) is required.'
        });
      }

      const { email, transferData } = req.body || {};
      if (!transferData || typeof transferData !== 'object') {
        return res.status(400).json({ error: 'transferData payload is required.' });
      }

      if (transferData.email) {
        const recipientCheck = validateEmailAddress(transferData.email);
        if (!recipientCheck.valid) {
          return res.status(400).json({ error: recipientCheck.error });
        }
      }

      let session = null;
      let transferDoc = null;
      let normalizedAmount = 0;

      try {
        await connectDB();
        const org = getOrgConfig();

        const normalizedOrgName = String(transferData.orgName).trim();
        const normalizedAccount = String(transferData.accountNumber).trim();
        const normalizedIfsc = String(transferData.ifscCode).trim().toUpperCase();
        normalizedAmount = Number(transferData.amount);
        const maskedAcc = maskAccountNumber(normalizedAccount);

        // 1. Replay / in-flight check before bank verification or reserve mutation
        const existing = await TransferAid.findOne({ idempotencyKey }).lean();
        if (existing) {
          if (existing.status === 'SETTLED') {
            return res.status(200).json(
              existing.responsePayload || {
                message: 'Payment Successful',
                replayed: true,
                status: existing.status,
                transactionId: existing._id,
                accountNumber: maskedAcc
              }
            );
          }
          if (existing.status === 'FAILED') {
            return res.status(409).json({
              error: 'Previous transfer with this Idempotency-Key failed.',
              status: existing.status,
              transactionId: existing._id,
              failureReason: existing.failureReason
            });
          }
          return res.status(409).json({
            error: 'A transfer with this Idempotency-Key is already in progress.',
            status: existing.status,
            transactionId: existing._id
          });
        }

        // 2. Claim idempotency key FIRST (PENDING)
        const payload = {
          orgName: normalizedOrgName,
          address: String(transferData.address || '').trim(),
          ciaNumber: String(transferData.ciaNumber || '').trim(),
          email: transferData.email ? String(transferData.email).toLowerCase().trim() : '',
          amount: normalizedAmount,
          accountNumber: normalizedAccount,
          ifscCode: normalizedIfsc,
          idempotencyKey,
          status: 'PENDING',
          senderEmail:
            req.user?.email ||
            email ||
            org.governanceEmail ||
            'governance@example.invalid',
          authorizedAt: new Date()
        };

        if (req.user?.role === 'AGENT') {
          payload.agentId = req.user._id;
        }

        try {
          transferDoc = await TransferAid.create(payload);
        } catch (err) {
          if (err?.code === 11000) {
            return res.status(409).json({
              error: 'Duplicate Idempotency-Key: transfer is already being processed.'
            });
          }
          throw err;
        }

        // 3. Bank verification
        const verification = await verifyBankAccountWithGateway({
          accountNumber: normalizedAccount,
          ifsc: normalizedIfsc,
          orgName: normalizedOrgName
        });
        if (!verification.valid) {
          await TransferAid.updateOne(
            { _id: transferDoc._id, status: 'PENDING' },
            { $set: { status: 'FAILED', failureReason: 'BANK_VERIFICATION_FAILED' } }
          );
          return res.status(400).json({ error: 'Bank account verification failed. Please check details.' });
        }

        // 4. Atomic reserve debit + ledger entry inside a MongoDB transaction
        try {
          session = await mongoose.startSession();
          session.startTransaction();
        } catch (txErr) {
          logger.error({ err: txErr?.message || txErr }, 'MongoDB transaction unavailable for aid transfer');
          await TransferAid.updateOne(
            { _id: transferDoc._id, status: 'PENDING' },
            { $set: { status: 'FAILED', failureReason: 'TRANSACTION_UNAVAILABLE' } }
          );
          return res.status(503).json({
            error: 'Transactional aid transfers are temporarily unavailable. Please try again later.'
          });
        }

        const reserved = await TreasuryReserve.findOneAndUpdate(
          { _id: org.reserveId, balance: { $gte: normalizedAmount } },
          { $inc: { balance: -normalizedAmount } },
          { returnDocument: 'after', session }
        );
        if (!reserved) {
          await session.abortTransaction();
          await TransferAid.updateOne(
            { _id: transferDoc._id },
            { $set: { status: 'FAILED', failureReason: 'INSUFFICIENT_RESERVE' } }
          );
          return res.status(409).json({ error: 'Insufficient available reserve for disbursement.' });
        }

        await TransferAid.updateOne(
          { _id: transferDoc._id },
          { $set: { status: 'INITIATED' } },
          { session }
        );
        await createLedgerEntry('SPENT', normalizedOrgName, normalizedAmount, transferDoc._id, session);
        await session.commitTransaction();

        const responsePayload = {
          message: 'Payment Successful',
          status: 'SETTLED',
          transactionId: transferDoc._id,
          accountNumber: maskedAcc,
          remainingBalance: reserved.balance
        };

        await TransferAid.updateOne(
          { _id: transferDoc._id },
          { $set: { status: 'SETTLED', responsePayload } }
        );

        await recordAudit({
          req,
          action: 'AID_TRANSFER',
          actorId: req.user?._id,
          actorEmail: req.user?.email,
          targetResource: normalizedOrgName,
          status: 'SUCCESS',
          details: {
            amount: normalizedAmount,
            orgName: normalizedOrgName,
            maskedAccount: maskedAcc,
            idempotencyKey
          }
        });

        if (payload.email) {
          try {
            const safeOrgName = escapeHtml(normalizedOrgName);
            const safeDisbursedAmount = org.formatAmount(normalizedAmount);
            const safeSymbol = escapeHtml(org.currencySymbol);

            const disburseHtml = renderOfficialEmailHtml({
              title: 'Aid Disbursement Confirmation',
              preheader: `Aid disbursement of ${org.currencySymbol}${safeDisbursedAmount} processed for ${safeOrgName}.`,
              contentHtml: `
                <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Aid Disbursement Approved &amp; Processed</h2>
                <p>Hello <strong>${safeOrgName}</strong>,</p>
                <p>Your approved humanitarian aid disbursement has been recorded by ${escapeHtml(org.name)}.</p>
                <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid ${escapeHtml(org.primaryColor)}; border-radius: 6px; margin: 22px 0;">
                  <p style="margin: 0 0 8px;"><strong>Organization / Beneficiary:</strong> ${safeOrgName}</p>
                  <p style="margin: 0 0 8px;"><strong>Disbursed Amount:</strong> ${safeSymbol}${safeDisbursedAmount}</p>
                  <p style="margin: 0 0 8px;"><strong>Account Number:</strong> ${maskedAcc}</p>
                  <p style="margin: 0;"><strong>Transaction ID:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-family: monospace;">${transferDoc._id}</code></p>
                </div>
                <p style="font-size: 13px; color: #64748b;">
                  This transaction has been logged onto the ${escapeHtml(org.name)} Governance Ledger.
                </p>
              `,
              footerNote: `Disbursement Confirmation &bull; Reference ID: ${transferDoc._id}`
            });

            await sendMailHelper({
              to: payload.email,
              subject: `Aid Disbursement Confirmation - ${org.name}`,
              fromName: `${org.shortName} Governance`,
              html: disburseHtml,
              text: `Hello ${normalizedOrgName}, your disbursement of ${org.currency} ${normalizedAmount} has been recorded for account ${maskedAcc}. Transaction ID: ${transferDoc._id}.`
            });
          } catch (mailErr) {
            logger.error({ err: mailErr.message }, 'Disbursement mail warning');
          }
        }

        return res.status(200).json(responsePayload);
      } catch (error) {
        if (session) {
          try {
            await session.abortTransaction();
          } catch {
            // Ignore abort errors
          }
        }

        // Only refund reserve if debit committed and payout gateway explicitly rejected
        const isConfirmedRejection = Boolean(error?.isDefinitiveFailure);
        if (transferDoc && isConfirmedRejection && normalizedAmount > 0) {
          try {
            await TreasuryReserve.findOneAndUpdate(
              { _id: getOrgConfig().reserveId },
              { $inc: { balance: normalizedAmount } }
            );
            await TransferAid.updateOne(
              { _id: transferDoc._id },
              { $set: { status: 'FAILED', failureReason: error?.message || 'PAYOUT_REJECTED' } }
            );
            return res.status(502).json({
              error: 'Payout rejected by provider; reserve refunded.',
              status: 'FAILED',
              transactionId: transferDoc._id
            });
          } catch (refundErr) {
            logger.error({ err: refundErr?.message || refundErr }, 'Reserve refund error');
          }
        }

        if (transferDoc && error?.code !== 11000) {
          const current = await TransferAid.findById(transferDoc._id).select('status').lean();
          if (current?.status === 'INITIATED') {
            return res.status(202).json({
              ok: false,
              status: 'INITIATED',
              transactionId: transferDoc._id,
              message: 'Payout status is pending confirmation. Retry with the same Idempotency-Key.'
            });
          }
          if (current?.status === 'PENDING') {
            await TransferAid.updateOne(
              { _id: transferDoc._id },
              { $set: { status: 'FAILED', failureReason: error?.message || 'TRANSFER_ABORTED' } }
            );
          }
        }

        if (error.status === 503) {
          return res.status(503).json({ error: error.message });
        }
        logger.error({ err: error?.message || error }, 'Transfer transaction aborted');
        const isProd = process.env.NODE_ENV === 'production';
        return res.status(500).json({ error: isProd ? 'Transfer failed.' : error.message });
      } finally {
        if (session) session.endSession();
      }
    }
  );

  return router;
}