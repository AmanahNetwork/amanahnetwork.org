import mongoose from 'mongoose';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, maskAccountNumber } from '../utils/security.js';
import { verifyBankAccountWithGateway } from './paymentService.js';
import { createLedgerEntry } from './ledgerService.js';
import { renderOfficialEmailHtml, sendMailHelper } from './mailService.js';
import { shouldUseMinorUnits, toMinorUnits } from '../utils/money.js';
import logger from '../utils/logger.js';

function checkExistingTransfer(existing, maskedAcc) {
  if (existing.status === 'SETTLED') {
    return {
      status: 200,
      body: existing.responsePayload || {
        message: 'Payment Successful',
        replayed: true,
        status: existing.status,
        transactionId: existing._id,
        accountNumber: maskedAcc
      }
    };
  }
  if (existing.status === 'FAILED') {
    return {
      status: 409,
      body: {
        error: 'Previous transfer with this Idempotency-Key failed.',
        status: existing.status,
        transactionId: existing._id,
        failureReason: existing.failureReason
      }
    };
  }
  return {
    status: 409,
    body: {
      error: 'A transfer with this Idempotency-Key is already in progress.',
      status: existing.status,
      transactionId: existing._id
    }
  };
}

async function sendDisbursementEmail({ email, orgName, amount, maskedAcc, txId, org }) {
  if (!email) return;
  try {
    const safeOrgName = escapeHtml(orgName);
    const safeAmt = org.formatAmount(amount);
    const safeSymbol = escapeHtml(org.currencySymbol);
    const html = renderOfficialEmailHtml({
      title: 'Aid Disbursement Confirmation',
      preheader: `Aid disbursement of ${org.currencySymbol}${safeAmt} processed for ${safeOrgName}.`,
      contentHtml: `
        <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Aid Disbursement Recorded</h2>
        <p>Hello <strong>${safeOrgName}</strong>,</p>
        <p>Your approved humanitarian aid disbursement has been recorded on the ${escapeHtml(org.name)} Governance Ledger (manual bank settlement applies unless automated payout rails are enabled).</p>
        <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid ${escapeHtml(org.primaryColor)}; border-radius: 6px; margin: 22px 0;">
          <p style="margin: 0 0 8px;"><strong>Organization / Beneficiary:</strong> ${safeOrgName}</p>
          <p style="margin: 0 0 8px;"><strong>Disbursed Amount:</strong> ${safeSymbol}${safeAmt}</p>
          <p style="margin: 0 0 8px;"><strong>Account Number:</strong> ${maskedAcc}</p>
          <p style="margin: 0;"><strong>Transaction ID:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-family: monospace;">${txId}</code></p>
        </div>
        <p style="font-size: 13px; color: #64748b;">This transaction has been logged onto the ${escapeHtml(org.name)} Governance Ledger.</p>
      `,
      footerNote: `Disbursement Confirmation &bull; Reference ID: ${txId}`
    });
    await sendMailHelper({
      to: email,
      subject: `Aid Disbursement Confirmation - ${org.name}`,
      fromName: `${org.shortName} Governance`,
      html,
      text: `Hello ${orgName}, your disbursement of ${org.currency} ${amount} has been recorded for account ${maskedAcc}. Transaction ID: ${txId}.`
    });
  } catch (mailErr) {
    logger.error({ err: mailErr.message }, 'Disbursement mail warning');
  }
}

const buildTransferPayload = ({ req, email, transferData, idempotencyKey, org }) => ({
  orgName: String(transferData.orgName).trim(),
  address: String(transferData.address || '').trim(),
  ciaNumber: String(transferData.ciaNumber || '').trim(),
  email: transferData.email ? String(transferData.email).toLowerCase().trim() : '',
  amount: Number(transferData.amount),
  accountNumber: String(transferData.accountNumber).trim(),
  ifscCode: String(transferData.ifscCode).trim().toUpperCase(),
  idempotencyKey,
  status: 'PENDING',
  senderEmail: req.user?.email || email || org.governanceEmail || 'governance@example.invalid',
  authorizedAt: new Date(),
  ...(req.user?.role === 'AGENT' ? { agentId: req.user._id } : {})
});

const markTransferFailed = (id, failureReason) =>
  TransferAid.updateOne({ _id: id }, { $set: { status: 'FAILED', failureReason } });

const startTransferTx = async (transferId) => {
  try {
    const session = await mongoose.startSession();
    session.startTransaction();
    return { session };
  } catch (txErr) {
    logger.error(
      { err: txErr?.message || txErr },
      'MongoDB transaction unavailable for aid transfer'
    );
    await TransferAid.updateOne(
      { _id: transferId, status: 'PENDING' },
      { $set: { status: 'FAILED', failureReason: 'TRANSACTION_UNAVAILABLE' } }
    );
    return {
      errorResponse: {
        status: 503,
        body: {
          error: 'Transactional aid transfers are temporarily unavailable. Please try again later.'
        }
      }
    };
  }
};

const debitReserveAndLog = async ({ session, org, payload, transferDoc }) => {
  const amountMinor = toMinorUnits(payload.amount);
  const debitFilter = shouldUseMinorUnits()
    ? { _id: org.reserveId, balanceMinor: { $gte: amountMinor } }
    : { _id: org.reserveId, balance: { $gte: payload.amount } };
  const reserved = await TreasuryReserve.findOneAndUpdate(
    debitFilter,
    { $inc: { balance: -payload.amount, balanceMinor: -amountMinor } },
    { returnDocument: 'after', session }
  );
  if (!reserved) {
    await session.abortTransaction();
    await markTransferFailed(transferDoc._id, 'INSUFFICIENT_RESERVE');
    return null;
  }
  await TransferAid.updateOne(
    { _id: transferDoc._id },
    { $set: { status: 'INITIATED' } },
    { session }
  );
  await createLedgerEntry('SPENT', payload.orgName, payload.amount, transferDoc._id, session);
  await session.commitTransaction();
  return reserved;
};

const refundDefinitiveFailure = async ({ transferDoc, org, amount, error }) => {
  await TreasuryReserve.findOneAndUpdate(
    { _id: org.reserveId },
    { $inc: { balance: amount, balanceMinor: toMinorUnits(amount) } }
  );
  await markTransferFailed(transferDoc._id, error?.message || 'PAYOUT_REJECTED');
  return {
    status: 502,
    body: {
      error: 'Payout rejected by provider; reserve refunded.',
      status: 'FAILED',
      transactionId: transferDoc._id
    }
  };
};

const reconcileAbortedTransfer = async (transferDoc, error) => {
  const current = await TransferAid.findById(transferDoc._id).select('status').lean();
  if (current?.status === 'INITIATED') {
    return {
      status: 202,
      body: {
        ok: false,
        status: 'INITIATED',
        transactionId: transferDoc._id,
        message: 'Payout status is pending confirmation. Retry with the same Idempotency-Key.'
      }
    };
  }
  if (current?.status === 'PENDING') {
    await markTransferFailed(transferDoc._id, error?.message || 'TRANSFER_ABORTED');
  }
  return null;
};

const handleTransferError = async ({ error, session, transferDoc, org, amount }) => {
  if (session) await session.abortTransaction().catch(() => {});
  if (transferDoc && error?.isDefinitiveFailure && amount > 0) {
    return refundDefinitiveFailure({ transferDoc, org, amount, error });
  }
  if (transferDoc && error?.code !== 11000) {
    const pendingRes = await reconcileAbortedTransfer(transferDoc, error);
    if (pendingRes) return pendingRes;
  }
  if (error?.status === 503) return { status: 503, body: { error: error.message } };
  logger.error({ err: error?.message || error }, 'Transfer transaction aborted');
  return {
    status: 500,
    body: { error: process.env.NODE_ENV === 'production' ? 'Transfer failed.' : error?.message }
  };
};

const createPendingTransfer = async (payload) => {
  try {
    return { doc: await TransferAid.create(payload) };
  } catch (err) {
    if (err?.code === 11000) {
      return {
        errorResponse: {
          status: 409,
          body: { error: 'Duplicate Idempotency-Key: transfer is already being processed.' }
        }
      };
    }
    throw err;
  }
};

export async function executeAidTransfer({ req, email, transferData, idempotencyKey }) {
  const org = getOrgConfig();
  const payload = buildTransferPayload({ req, email, transferData, idempotencyKey, org });
  const maskedAcc = maskAccountNumber(payload.accountNumber);

  const existing = await TransferAid.findOne({ idempotencyKey }).lean();
  if (existing) return checkExistingTransfer(existing, maskedAcc);

  let transferDoc = null;
  let session = null;
  try {
    const created = await createPendingTransfer(payload);
    if (created.errorResponse) return created.errorResponse;
    transferDoc = created.doc;

    const verification = await verifyBankAccountWithGateway({
      accountNumber: payload.accountNumber,
      ifsc: payload.ifscCode,
      orgName: payload.orgName
    });
    if (!verification.valid) {
      await TransferAid.updateOne(
        { _id: transferDoc._id, status: 'PENDING' },
        { $set: { status: 'FAILED', failureReason: 'BANK_VERIFICATION_FAILED' } }
      );
      return {
        status: 400,
        body: { error: 'Bank account verification failed. Please check details.' }
      };
    }

    const tx = await startTransferTx(transferDoc._id);
    if (tx.errorResponse) return tx.errorResponse;
    session = tx.session;

    const reserved = await debitReserveAndLog({ session, org, payload, transferDoc });
    if (!reserved)
      return { status: 409, body: { error: 'Insufficient available reserve for disbursement.' } };

    const responsePayload = {
      message: 'Disbursement recorded on ledger (manual bank settlement required).',
      payoutMode: 'MANUAL_BOOKKEEPING',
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
      targetResource: payload.orgName,
      status: 'SUCCESS',
      details: {
        amount: payload.amount,
        orgName: payload.orgName,
        maskedAccount: maskedAcc,
        idempotencyKey
      }
    });
    await sendDisbursementEmail({
      email: payload.email,
      orgName: payload.orgName,
      amount: payload.amount,
      maskedAcc,
      txId: transferDoc._id,
      org
    });
    return { status: 200, body: responsePayload };
  } catch (error) {
    return handleTransferError({ error, session, transferDoc, org, amount: payload.amount });
  } finally {
    if (session) session.endSession();
  }
}
