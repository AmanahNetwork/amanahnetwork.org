import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { createLedgerEntry } from './ledgerService.js';
import { shouldUseMinorUnits, toMinorUnits } from '../utils/money.js';
import logger from '../utils/logger.js';

export { applyPayoutWebhookTx, recordPayoutAudit } from './payoutWebhookHelpers.js';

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

/** @param {RazorpayPaymentEntity} p @param {string} paymentId */
const isMatchingOrgCurrency = (p, paymentId) => {
  const expectedCurrency = getOrgConfig().currency.toUpperCase();
  const eventCurrency = nonEmptyStr(p.currency, expectedCurrency).toUpperCase();
  if (eventCurrency === expectedCurrency) return true;
  logger.warn(
    { paymentId, eventCurrency, expectedCurrency },
    'Ignored payment.captured webhook with mismatched currency'
  );
  return false;
};

/** @param {RazorpayWebhookEvent} event */
const parseValidCapturedPayment = (event) => {
  const p = event.payload?.payment?.entity;
  const amountInr = Number(p?.amount) / 100;
  const paymentId = nonEmptyStr(p?.id);
  if (!p || !paymentId || !Number.isFinite(amountInr) || amountInr <= 0) return null;
  if (!isMatchingOrgCurrency(p, paymentId)) return null;
  return { p, amountInr, paymentId };
};

/**
 * @param {RazorpayWebhookEvent} event
 * @param {import('mongoose').ClientSession} session
 */
export const handleCapturedPaymentEvent = async (event, session) => {
  const parsed = parseValidCapturedPayment(event);
  if (!parsed) return;
  const { p, amountInr, paymentId } = parsed;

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
