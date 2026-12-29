import crypto from 'crypto';
import mongoose from 'mongoose';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import '../models/WebhookEvent.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { createLedgerEntry } from './ledgerService.js';
import { recordAudit } from '../utils/auditLogger.js';
import { safeCompare } from '../utils/security.js';
import { shouldUseMinorUnits, toMinorUnits } from '../utils/money.js';
import logger from '../utils/logger.js';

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
 */

/**
 * @param {string | Uint8Array | null | undefined} rawBody
 * @param {unknown} signatureHeader
 * @param {string | null | undefined} secret
 * @returns {boolean}
 */
export function verifyHmacHex(rawBody, signatureHeader, secret) {
  if (!rawBody || !signatureHeader || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeCompare(expected, String(signatureHeader).trim());
}

/**
 * @param {{ body?: unknown, rawBody?: unknown }} req
 * @returns {Uint8Array}
 */
export function getRawBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  return Buffer.from(JSON.stringify(req.body || ''));
}

/**
 * @param {string | null | undefined} referenceId
 * @param {string | null | undefined} providerPayoutId
 * @returns {Record<string, unknown> | null}
 */
export function buildTransferLookup(referenceId, providerPayoutId) {
  /** @type {Array<Record<string, unknown>>} */
  const clauses = [];
  if (referenceId && mongoose.Types.ObjectId.isValid(referenceId)) {
    clauses.push({ _id: referenceId });
  }
  if (providerPayoutId) {
    clauses.push({ providerPayoutId });
  }
  if (clauses.length === 0) return null;
  return clauses.length === 1 ? clauses[0] : { $or: clauses };
}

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
const handleCapturedPaymentEvent = async (event, session) => {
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
const handleRefundProcessedEvent = async (event, session) => {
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
 * @param {{ eventId: string, event: RazorpayWebhookEvent }} params
 */
export async function processRazorpayWebhookEvent({ eventId, event }) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await mongoose.connection
        .collection('webhookevents')
        .insertOne(
          { eventId, provider: 'razorpay', event: event.event, createdAt: new Date() },
          { session }
        );
      if (event.event === 'payment.captured') await handleCapturedPaymentEvent(event, session);
      if (event.event === 'refund.processed') await handleRefundProcessedEvent(event, session);
    });
    return { status: 200, body: { received: true } };
  } catch (err) {
    const e = /** @type {ErrorLike | null} */ (err);
    if (e?.code === 11000) return { status: 200, body: { received: true, duplicate: true } };
    if (e?.status === 409) return { status: 409, body: { error: e.message } };
    return { status: 500, body: { error: 'Webhook processing failed.' } };
  } finally {
    await session.endSession();
  }
}

/**
 * @param {{
 *   req: WebhookRequest,
 *   eventId: string,
 *   event: string,
 *   lookup: Record<string, unknown>,
 *   providerPayoutId?: string | null,
 *   failureReason?: string | null,
 *   isSettled: boolean
 * }} params
 */
export async function processPayoutWebhookEvent({
  req,
  eventId,
  event,
  lookup,
  providerPayoutId,
  failureReason,
  isSettled
}) {
  const session = await mongoose.startSession();
  try {
    /** @type {PayoutOutcome} */
    let outcome = { ok: true, idempotent: true };
    await session.withTransaction(async () => {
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
        outcome = {
          ok: true,
          idempotent: true,
          status: transfer.status,
          transactionId: transfer._id
        };
        return;
      }

      if (isSettled) {
        const claimed = await TransferAid.findOneAndUpdate(
          { _id: transfer._id, status: { $in: ['PENDING', 'INITIATED'] } },
          {
            $set: {
              status: 'SETTLED',
              providerPayoutId: providerPayoutId || transfer.providerPayoutId || null,
              responsePayload: {
                message: 'Payment Successful',
                status: 'SETTLED',
                transactionId: transfer._id,
                providerPayoutId: providerPayoutId || transfer.providerPayoutId || null
              }
            }
          },
          { returnDocument: 'after', session }
        );
        if (!claimed) {
          outcome = { ok: true, idempotent: true, transactionId: transfer._id };
          return;
        }
        await createLedgerEntry('SPENT', transfer.orgName, transfer.amount, transfer._id, session);
        outcome = { ok: true, status: 'SETTLED', transactionId: transfer._id };
        return;
      }

      const claimedFailure = await TransferAid.findOneAndUpdate(
        { _id: transfer._id, status: { $in: ['PENDING', 'INITIATED'] } },
        {
          $set: {
            status: 'FAILED',
            providerPayoutId: providerPayoutId || transfer.providerPayoutId || null,
            failureReason
          }
        },
        { returnDocument: 'after', session }
      );
      if (!claimedFailure) {
        outcome = { ok: true, idempotent: true, transactionId: transfer._id };
        return;
      }
      await TreasuryReserve.findOneAndUpdate(
        { _id: getOrgConfig().reserveId },
        { $inc: { balance: transfer.amount, balanceMinor: toMinorUnits(transfer.amount) } },
        { session }
      );
      outcome = { ok: true, status: 'FAILED', refunded: true, transactionId: transfer._id };
    });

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
    return { status: 200, body: outcome };
  } catch (err) {
    const e = /** @type {ErrorLike | null} */ (err);
    if (e?.code === 11000)
      return { status: 200, body: { ok: true, idempotent: true, duplicate: true } };
    if (e?.status === 404) return { status: 404, body: { error: e.message } };
    logger.error({ err: e?.message || e }, 'Payout webhook reconciliation error');
    return { status: 500, body: { error: 'Payout reconciliation failed.' } };
  } finally {
    await session.endSession();
  }
}
