import mongoose from 'mongoose';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { createLedgerEntry } from './ledgerService.js';
import { recordAudit } from '../utils/auditLogger.js';
import { shouldUseMinorUnits, toMinorUnits } from '../utils/money.js';

/**
 * @typedef {{
 *   id?: unknown,
 *   email?: unknown,
 *   contact?: unknown,
 *   order_id?: unknown,
 *   currency?: unknown,
 *   amount?: unknown,
 *   notes?: { donorName?: unknown, projectTitle?: unknown }
 * }} RazorpayPaymentEntity
 *
 * @typedef {{
 *   event?: string,
 *   payload?: {
 *     payment?: { entity?: RazorpayPaymentEntity },
 *     refund?: { entity?: { id?: unknown, payment_id?: unknown, amount?: unknown } }
 *   }
 * }} RazorpayWebhookEvent
 *
 * @typedef {{
 *   headers?: Record<string, string | string[] | undefined>,
 *   socket?: { remoteAddress?: string },
 *   ip?: string,
 *   body?: unknown,
 *   rawBody?: unknown,
 *   user?: { _id?: unknown, email?: string, role?: string }
 * }} WebhookRequest
 *
 * @typedef {{
 *   ok: boolean,
 *   idempotent?: boolean,
 *   status?: string,
 *   refunded?: boolean,
 *   transactionId?: unknown
 * }} PayoutOutcome
 *
 * @typedef {{ code?: unknown, status?: unknown, message?: string }} ErrorLike
 *
 * @typedef {{
 *   _id: unknown,
 *   status: string,
 *   orgName: string,
 *   amount: number,
 *   providerPayoutId?: string | null
 * }} LeanTransferAid
 */

/**
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
const nonEmptyStr = (value, fallback = '') =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback;

/** @param {RazorpayPaymentEntity} p */
const buildCapturedDonationInsert = (p) => ({
  donorEmail: nonEmptyStr(p.email, 'webhook@razorpay.invalid'),
  donorName: nonEmptyStr(p.notes?.donorName, 'Razorpay Donor'),
  mobileNumber: nonEmptyStr(p.contact, '0000000000'),
  projectTitle: nonEmptyStr(p.notes?.projectTitle, 'General Donation'),
  orderId: nonEmptyStr(p.order_id),
  paymentId: nonEmptyStr(p.id),
  currency: nonEmptyStr(p.currency, getOrgConfig().currency)
});

/**
 * @param {RazorpayWebhookEvent} event
 * @param {import('mongoose').ClientSession} session
 */
export const handleCapturedPaymentEvent = async (event, session) => {
  const p = event.payload?.payment?.entity;
  const amountInr = Number(p?.amount) / 100;
  const paymentId = nonEmptyStr(p?.id);
  if (!p || !paymentId || !Number.isFinite(amountInr) || amountInr <= 0) return;

  await Donation.findOneAndUpdate(
    { paymentId: { $eq: paymentId } },
    {
      $setOnInsert: buildCapturedDonationInsert(p),
      $set: { status: 'CAPTURED', amount: amountInr, amountMinor: toMinorUnits(amountInr) }
    },
    { upsert: true, session }
  );
  await TreasuryReserve.findOneAndUpdate(
    { _id: getOrgConfig().reserveId },
    { $inc: { balance: amountInr, balanceMinor: toMinorUnits(amountInr) } },
    { upsert: true, session }
  );
  await createLedgerEntry(
    'RECEIVED',
    nonEmptyStr(p.notes?.donorName, paymentId),
    amountInr,
    paymentId,
    session
  );
};

/**
 * @param {number} refundInr
 * @param {number} refundMinor
 */
const buildRefundDebitFilter = (refundInr, refundMinor) =>
  shouldUseMinorUnits()
    ? { _id: getOrgConfig().reserveId, balanceMinor: { $gte: refundMinor } }
    : { _id: getOrgConfig().reserveId, balance: { $gte: refundInr } };

/** @param {RazorpayWebhookEvent} event */
const parseRefundEntity = (event) => {
  const r = event.payload?.refund?.entity;
  const refundInr = Number(r?.amount) / 100;
  const refundId = nonEmptyStr(r?.id);
  const refundPaymentId = nonEmptyStr(r?.payment_id);
  if (!refundId || !refundPaymentId || !Number.isFinite(refundInr) || refundInr <= 0) return null;
  return { refundInr, refundId, refundPaymentId };
};

/**
 * @param {RazorpayWebhookEvent} event
 * @param {import('mongoose').ClientSession} session
 */
export const handleRefundProcessedEvent = async (event, session) => {
  const parsed = parseRefundEntity(event);
  if (!parsed) return;
  const { refundInr, refundId, refundPaymentId } = parsed;

  const existingRefund = await Ledger.findOne({
    actionType: 'SPENT',
    transactionId: { $eq: refundId }
  }).session(session);
  if (existingRefund) return;

  await Donation.updateOne(
    { paymentId: { $eq: refundPaymentId } },
    { $set: { status: 'REFUNDED' } },
    { session }
  );
  const refundMinor = toMinorUnits(refundInr);
  const debited = await TreasuryReserve.findOneAndUpdate(
    buildRefundDebitFilter(refundInr, refundMinor),
    { $inc: { balance: -refundInr, balanceMinor: -refundMinor } },
    { returnDocument: 'after', session }
  );
  if (!debited) {
    /** @type {Error & { status?: number }} */
    const err = new Error('Insufficient treasury reserve for refund.');
    err.status = 409;
    throw err;
  }
  await createLedgerEntry('SPENT', `REFUND:${refundPaymentId}`, refundInr, refundId, session);
};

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
  const claimedFailure = await TransferAid.findOneAndUpdate(
    { _id: transfer._id, status: { $in: ['PENDING', 'INITIATED'] } },
    {
      $set: {
        status: 'FAILED',
        providerPayoutId: resolvedPayoutId,
        failureReason
      }
    },
    { returnDocument: 'after', session }
  );
  if (!claimedFailure) {
    return { ok: true, idempotent: true, transactionId: transfer._id };
  }
  await TreasuryReserve.findOneAndUpdate(
    { _id: getOrgConfig().reserveId },
    { $inc: { balance: transfer.amount, balanceMinor: toMinorUnits(transfer.amount) } },
    { session }
  );
  return { ok: true, status: 'FAILED', refunded: true, transactionId: transfer._id };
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
