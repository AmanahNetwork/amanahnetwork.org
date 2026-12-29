import mongoose from 'mongoose';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { maskAccountNumber } from '../utils/security.js';
import { verifyBankAccountWithGateway } from './paymentService.js';
import { createLedgerEntry } from './ledgerService.js';
import { shouldUseMinorUnits, toMinorUnits } from '../utils/money.js';
import logger from '../utils/logger.js';
import {
  buildTransferPayload,
  checkExistingTransfer,
  createPendingTransfer,
  handleTransferError,
  markTransferFailed,
  sendDisbursementEmail
} from './transferHelpers.js';

/** @param {unknown} transferId */
const startTransferTx = async (transferId) => {
  try {
    const session = await mongoose.startSession();
    session.startTransaction();
    return { session };
  } catch (txErr) {
    logger.error(
      { err: txErr instanceof Error ? txErr.message : txErr },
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

/**
 * @param {{
 *   session: import('mongoose').ClientSession,
 *   org: ReturnType<typeof getOrgConfig>,
 *   payload: import('./transferHelpers.js').TransferPayload,
 *   transferDoc: { _id: unknown }
 * }} params
 */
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

/**
 * @param {{
 *   req: import('./transferHelpers.js').TransferRequest,
 *   org: ReturnType<typeof getOrgConfig>,
 *   payload: import('./transferHelpers.js').TransferPayload,
 *   transferDoc: { _id: unknown },
 *   reserved: { balance: number },
 *   maskedAcc: string,
 *   idempotencyKey: string
 * }} params
 */
const finalizeSettledTransfer = async ({
  req,
  org,
  payload,
  transferDoc,
  reserved,
  maskedAcc,
  idempotencyKey
}) => {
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
};

/**
 * @param {{
 *   req: import('./transferHelpers.js').TransferRequest,
 *   email?: string,
 *   transferData: import('./transferHelpers.js').TransferInput,
 *   idempotencyKey: string
 * }} params
 */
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
    if (!reserved) {
      return { status: 409, body: { error: 'Insufficient available reserve for disbursement.' } };
    }

    return finalizeSettledTransfer({
      req,
      org,
      payload,
      transferDoc,
      reserved,
      maskedAcc,
      idempotencyKey
    });
  } catch (error) {
    return handleTransferError({ error, session, transferDoc, org, amount: payload.amount });
  } finally {
    if (session) session.endSession();
  }
}
