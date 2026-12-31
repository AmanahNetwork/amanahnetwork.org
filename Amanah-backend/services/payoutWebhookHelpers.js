import mongoose from 'mongoose';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { createLedgerEntry } from './ledgerService.js';
import { recordAudit } from '../utils/auditLogger.js';
import { toMinorUnits } from '../utils/money.js';

/**
 * @typedef {import('./webhookHelpers.js').LeanTransferAid} LeanTransferAid
 * @typedef {import('./webhookHelpers.js').PayoutOutcome} PayoutOutcome
 * @typedef {import('./webhookHelpers.js').WebhookRequest} WebhookRequest
 */

/**
 * @param {LeanTransferAid} transfer
 * @param {string | null | undefined} providerPayoutId
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<PayoutOutcome>}
 */
const settlePayoutTransfer = async (transfer, providerPayoutId, session) => {
  const resolvedPayoutId = providerPayoutId || transfer.providerPayoutId || null;
  const claimed = await TransferAid.findOneAndUpdate(
    { _id: transfer._id, status: { $in: ['PENDING', 'INITIATED'] } },
    {
      $set: {
        status: 'SETTLED',
        providerPayoutId: resolvedPayoutId,
        responsePayload: {
          message: 'Payment Successful',
          status: 'SETTLED',
          transactionId: transfer._id,
          providerPayoutId: resolvedPayoutId
        }
      }
    },
    { returnDocument: 'after', session }
  );
  if (!claimed) {
    return { ok: true, idempotent: true, transactionId: transfer._id };
  }
  await createLedgerEntry('SPENT', transfer.orgName, transfer.amount, transfer._id, session);
  return { ok: true, status: 'SETTLED', transactionId: transfer._id };
};

/**
 * @param {LeanTransferAid} transfer
 * @param {string | null | undefined} providerPayoutId
 * @param {string | null | undefined} failureReason
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<PayoutOutcome>}
 */
const failAndRefundPayoutTransfer = async (transfer, providerPayoutId, failureReason, session) => {
  const resolvedPayoutId = providerPayoutId || transfer.providerPayoutId || null;
  const prior = await TransferAid.findOneAndUpdate(
    { _id: transfer._id, status: { $in: ['PENDING', 'INITIATED'] } },
    {
      $set: {
        status: 'FAILED',
        providerPayoutId: resolvedPayoutId,
        failureReason
      }
    },
    { returnDocument: 'before', session }
  ).lean();
  if (!prior) {
    return { ok: true, idempotent: true, transactionId: transfer._id };
  }
  const shouldRefund = prior.status === 'INITIATED';
  if (shouldRefund) {
    await TreasuryReserve.findOneAndUpdate(
      { _id: getOrgConfig().reserveId },
      { $inc: { balance: transfer.amount, balanceMinor: toMinorUnits(transfer.amount) } },
      { session }
    );
  }
  return { ok: true, status: 'FAILED', refunded: shouldRefund, transactionId: transfer._id };
};

/**
 * @param {{
 *   eventId: string,
 *   event: string,
 *   lookup: Record<string, unknown>,
 *   providerPayoutId?: string | null,
 *   failureReason?: string | null,
 *   isSettled: boolean,
 *   session: import('mongoose').ClientSession
 * }} params
 * @returns {Promise<PayoutOutcome>}
 */
export const applyPayoutWebhookTx = async ({
  eventId,
  event,
  lookup,
  providerPayoutId,
  failureReason,
  isSettled,
  session
}) => {
  await mongoose.connection
    .collection('webhookevents')
    .insertOne({ eventId, provider: 'payout', event, createdAt: new Date() }, { session });

  const transfer = await TransferAid.findOne(lookup).session(session).lean();
  if (!transfer) {
    /** @type {Error & { status?: number }} */
    const notFoundErr = new Error('TransferAid record not found for reconciliation.');
    notFoundErr.status = 404;
    throw notFoundErr;
  }

  if (transfer.status === 'SETTLED' || transfer.status === 'FAILED') {
    return { ok: true, idempotent: true, status: transfer.status, transactionId: transfer._id };
  }
  if (isSettled) {
    return settlePayoutTransfer(transfer, providerPayoutId, session);
  }
  return failAndRefundPayoutTransfer(transfer, providerPayoutId, failureReason, session);
};

/**
 * @param {{
 *   req: WebhookRequest,
 *   outcome: PayoutOutcome,
 *   providerPayoutId?: string | null,
 *   failureReason?: string | null,
 *   eventId: string
 * }} params
 */
export const recordPayoutAudit = async ({
  req,
  outcome,
  providerPayoutId,
  failureReason,
  eventId
}) => {
  if (outcome.status === 'SETTLED') {
    await recordAudit({
      req,
      action: 'PAYOUT_SETTLED',
      targetResource: String(outcome.transactionId),
      status: 'SUCCESS',
      details: { providerPayoutId, eventId }
    });
  } else if (outcome.status === 'FAILED') {
    await recordAudit({
      req,
      action: 'PAYOUT_FAILED_REFUNDED',
      targetResource: String(outcome.transactionId),
      status: 'FAILED',
      details: { providerPayoutId, failureReason, eventId }
    });
  }
};
