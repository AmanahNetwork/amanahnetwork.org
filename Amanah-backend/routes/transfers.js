import express from 'express';
import mongoose from 'mongoose';
import { body, validationResult } from 'express-validator';
import adminAuth from '../middleware/adminAuth.js';
import TransferAid from '../models/TransferAid.js';
import { connectDB } from '../config/db.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, maskAccountNumber, validateEmailAddress } from '../utils/security.js';
import { transferIpLimiter, transferUserLimiter } from '../middleware/rateLimiters.js';
import { verifyBankAccountWithGateway } from '../services/paymentService.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';

export function createTransferRouter(secretTransferPath) {
  if (!secretTransferPath || typeof secretTransferPath !== 'string' || !secretTransferPath.startsWith('/')) {
    throw new Error('Invalid secretTransferPath provided to createTransferRouter');
  }

  const router = express.Router();

  router.get(secretTransferPath, adminAuth, (req, res) => {
    res.status(200).json({ message: 'Aid transfer gate operational. Use POST to execute fund transfers.' });
  });

  router.post(
    secretTransferPath,
    transferIpLimiter,
    adminAuth,
    transferUserLimiter,
    [
      body('email').isEmail().normalizeEmail(),
      body('transferData.email').optional().isEmail().normalizeEmail(),
      body('transferData.accountNumber').isLength({ min: 9, max: 18 }).isNumeric(),
      body('transferData.ifscCode').isLength({ min: 11, max: 11 }).trim().escape(),
      body('transferData.orgName').trim().notEmpty().escape(),
      body('transferData.amount').isFloat({ gt: 0 }).toFloat()
    ],
    async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { email, transferData } = req.body;
      if (transferData?.email) {
        const recipientCheck = validateEmailAddress(transferData.email);
        if (!recipientCheck.valid) {
          return res.status(400).json({ error: recipientCheck.error });
        }
      }

      let session = null;
      try {
        await connectDB();

        // Bank Verification (Razorpay or dev-only mock)
        const verification = await verifyBankAccountWithGateway({
          accountNumber: transferData.accountNumber,
          ifsc: transferData.ifscCode,
          orgName: transferData.orgName
        });
        if (!verification.valid) {
          return res.status(400).json({ error: 'Bank account verification failed. Please check details.' });
        }

        try {
          session = await mongoose.startSession();
          session.startTransaction();
        } catch {
          session = null;
        }

        const newTransfer = new TransferAid({
          ...transferData,
          agentId: req.user?._id || new mongoose.Types.ObjectId(),
          senderEmail: req.user?.email || email || process.env.GOVERNANCE_EMAIL || 'governance@amanahnetwork.org'
        });

        if (session) {
          await newTransfer.save({ session });
          await createLedgerEntry('SPENT', transferData.orgName, transferData.amount, newTransfer._id, session);
          await session.commitTransaction();
        } else {
          await newTransfer.save();
          await createLedgerEntry('SPENT', transferData.orgName, transferData.amount, newTransfer._id, null);
        }

        await recordAudit({
          req,
          action: 'AID_TRANSFER',
          actorId: req.user?._id,
          actorEmail: req.user?.email,
          targetResource: transferData.orgName,
          status: 'SUCCESS',
          details: {
            amount: transferData.amount,
            orgName: transferData.orgName,
            maskedAccount: maskAccountNumber(transferData.accountNumber)
          }
        });

        if (transferData.email) {
          try {
            const safeOrgName = escapeHtml(String(transferData.orgName));
            const safeDisbursedAmount = Number(transferData.amount).toLocaleString('en-IN');
            const maskedAcc = maskAccountNumber(transferData.accountNumber);

            const disburseHtml = renderOfficialEmailHtml({
              title: 'Aid Disbursement Confirmation',
              preheader: `Aid disbursement of ₹${safeDisbursedAmount} processed for ${safeOrgName}.`,
              contentHtml: `
                <h2 style="color: #284D3D; margin-top: 0; font-size: 20px;">Aid Disbursement Approved &amp; Processed</h2>
                <p>Hello <strong>${safeOrgName}</strong>,</p>
                <p>Your approved humanitarian aid disbursement has been successfully processed and transferred to your registered beneficiary account.</p>
                <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid #284D3D; border-radius: 6px; margin: 22px 0;">
                  <p style="margin: 0 0 8px;"><strong>Organization / Beneficiary:</strong> ${safeOrgName}</p>
                  <p style="margin: 0 0 8px;"><strong>Disbursed Amount:</strong> ₹${safeDisbursedAmount}</p>
                  <p style="margin: 0 0 8px;"><strong>Account Number:</strong> ${maskedAcc}</p>
                  <p style="margin: 0;"><strong>Transaction ID:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-family: monospace;">${newTransfer._id}</code></p>
                </div>
                <p style="font-size: 13px; color: #64748b;">
                  This transaction has been cryptographically signed and logged onto the immutable Amanah Governance Ledger.
                </p>
              `,
              footerNote: `Disbursement Confirmation &bull; Reference ID: ${newTransfer._id}`
            });

            await sendMailHelper({
              to: transferData.email,
              subject: 'Donation Disbursement Confirmation - Amanah Network',
              fromName: 'Amanah Governance',
              html: disburseHtml,
              text: `Hello ${transferData.orgName}, your donation of INR ${transferData.amount} has been successfully processed and sent to account ${maskedAcc}. Transaction ID: ${newTransfer._id}.`
            });
          } catch (mailErr) {
            console.error('Disbursement Mail Warning:', mailErr.message);
          }
        }

        return res.status(200).json({
          message: 'Payment Successful',
          transactionId: newTransfer._id,
          accountNumber: maskAccountNumber(transferData.accountNumber)
        });
      } catch (error) {
        if (session) {
          try {
            await session.abortTransaction();
          } catch {
            // Ignore abort errors
          }
        }
        if (error.status === 503) {
          return res.status(503).json({ error: error.message });
        }
        console.error('Transfer Transaction Aborted:', error);
        return res.status(500).json({ error: error.message });
      } finally {
        if (session) session.endSession();
      }
    }
  );

  return router;
}
