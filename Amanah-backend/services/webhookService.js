import crypto from 'crypto';
import mongoose from 'mongoose';
import WebhookEvent from '../models/WebhookEvent.js';
import { safeCompare } from '../utils/security.js';
import logger from '../utils/logger.js';
import {
  applyPayoutWebhookTx,
  handleCapturedPaymentEvent,
  handleRefundProcessedEvent,
  recordPayoutAudit
} from './webhookHelpers.js';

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
 * @param {{ eventId: string, event: import('./webhookHelpers.js').RazorpayWebhookEvent }} params
 */
export async function processRazorpayWebhookEvent({ eventId, event }) {
  // Fast-path duplicate check avoids opening a MongoDB transaction on retry storms.
  if (await WebhookEvent.exists({ eventId, provider: 'razorpay' })) {
    return { status: 200, body: { received: true, duplicate: true } };
  }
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
    const e = /** @type {import('./webhookHelpers.js').ErrorLike | null} */ (err);
    if (e?.code === 11000) return { status: 200, body: { received: true, duplicate: true } };
    if (e?.status === 409) return { status: 409, body: { error: e.message } };
    return { status: 500, body: { error: 'Webhook processing failed.' } };
  } finally {
    await session.endSession();
  }
}

/**
 * @param {{
 *   req: import('./webhookHelpers.js').WebhookRequest,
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
  // Fast-path duplicate check avoids opening a MongoDB transaction on retry storms.
  if (await WebhookEvent.exists({ eventId, provider: 'payout' })) {
    return { status: 200, body: { ok: true, idempotent: true, duplicate: true } };
  }
  const session = await mongoose.startSession();
  try {
    /** @type {import('./webhookHelpers.js').PayoutOutcome} */
    let outcome = { ok: true, idempotent: true };
    await session.withTransaction(async () => {
      outcome = await applyPayoutWebhookTx({
        eventId,
        event,
        lookup,
        providerPayoutId,
        failureReason,
        isSettled,
        session
      });
    });
    await recordPayoutAudit({ req, outcome, providerPayoutId, failureReason, eventId });
    return { status: 200, body: outcome };
  } catch (err) {
    const e = /** @type {import('./webhookHelpers.js').ErrorLike | null} */ (err);
    if (e?.code === 11000) {
      return { status: 200, body: { ok: true, idempotent: true, duplicate: true } };
    }
    if (e?.status === 404) return { status: 404, body: { error: e.message } };
    logger.error({ err: e?.message || e }, 'Payout webhook reconciliation error');
    return { status: 500, body: { error: 'Payout reconciliation failed.' } };
  } finally {
    await session.endSession();
  }
}
