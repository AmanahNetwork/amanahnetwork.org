import express from 'express';
import { connectDB } from '../config/db.js';
import { webhookLimiter } from '../middleware/rateLimiters.js';
import {
  buildTransferLookup,
  getRawBodyBuffer,
  processPayoutWebhookEvent,
  processRazorpayWebhookEvent,
  verifyHmacHex
} from '../services/webhookService.js';

const router = express.Router();

/**
 * @param {HttpRequest} req
 * @param {{
 *   secret: string,
 *   signature: string | string[] | undefined,
 *   missingMsg: string,
 *   invalidMsg: string
 * }} opts
 * @returns {{ ok: true, payload: Record<string, unknown> } | { ok: false, status: number, error: string }}
 */
const parseSignedJsonWebhook = (req, { secret, signature, missingMsg, invalidMsg }) => {
  if (!secret || !signature) return { ok: false, status: 400, error: missingMsg };
  const rawBody = getRawBodyBuffer(req);
  if (!verifyHmacHex(rawBody, signature, secret))
    return { ok: false, status: 401, error: invalidMsg };
  try {
    return {
      ok: true,
      payload: JSON.parse(/** @type {NodeBuffer} */ (rawBody).toString('utf8'))
    };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload.' };
  }
};

/** @param {string} event */
const resolvePayoutStatusFlags = (event) => ({
  isSettled: event.includes('processed') || event === 'payout.settled',
  isFailed: event.includes('failed') || event.includes('reversed') || event === 'payout.rejected'
});

/**
 * @param {Record<string, unknown>} payout
 * @param {Record<string, unknown>} payload
 * @returns {string}
 */
const extractFailureReason = (payout, payload) =>
  String(
    payout.error_description || payout.failure_reason || payload.failureReason || 'PAYOUT_FAILED'
  );

/** @param {...unknown} values */
const pickFirst = (...values) => values.find((v) => v !== undefined && v !== null && v !== '');

/** @param {Record<string, unknown>} [payload] */
const extractPayoutFields = (payload = {}) => {
  const event = typeof payload.event === 'string' ? payload.event : '';
  const nestedPayload = /** @type {{ payout?: { entity?: Record<string, unknown> } } | undefined} */ (
    payload.payload
  );
  const payout =
    nestedPayload?.payout?.entity ||
    /** @type {Record<string, unknown> | undefined} */ (payload.payout) ||
    {};
  const providerPayoutId = pickFirst(payout.id, payload.providerPayoutId);
  const referenceId = pickFirst(payout.reference_id, payload.referenceId, payload.transactionId);
  return {
    event,
    providerPayoutId: providerPayoutId ? String(providerPayoutId) : null,
    referenceId: referenceId ? String(referenceId) : null,
    failureReason: extractFailureReason(payout, payload),
    ...resolvePayoutStatusFlags(event)
  };
};

/**
 * @param {HttpRequest} req
 * @param {{ event: string, providerPayoutId: string | null, referenceId: string | null }} info
 * @returns {string}
 */
const resolvePayoutEventId = (req, { event, providerPayoutId, referenceId }) => {
  const hdr = req.headers['x-payout-event-id'] || req.headers['x-razorpay-event-id'];
  const headerStr = Array.isArray(hdr) ? hdr[0] : hdr;
  return headerStr || `${event}:${providerPayoutId || referenceId}`;
};

/**
 * @param {HttpRequest} req
 * @param {Record<string, unknown>} payload
 * @returns {string}
 */
const resolveRazorpayEventId = (req, payload) => {
  const nested = /** @type {{ payment?: { entity?: { id?: unknown } } } | undefined} */ (
    payload.payload
  );
  const hdr = req.headers['x-razorpay-event-id'] || nested?.payment?.entity?.id;
  const val = Array.isArray(hdr) ? hdr[0] : hdr;
  return val ? String(val) : '';
};

router.post(
  '/api/webhooks/razorpay',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    const parsed = parseSignedJsonWebhook(req, {
      secret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
      signature: String(req.headers['x-razorpay-signature'] || ''),
      missingMsg: 'Missing webhook signature.',
      invalidMsg: 'Invalid webhook signature.'
    });
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });

    const eventId = resolveRazorpayEventId(req, parsed.payload);
    if (!eventId) return res.status(400).json({ error: 'Missing event identifier.' });

    await connectDB();
    const result = await processRazorpayWebhookEvent({ eventId, event: parsed.payload });
    return res.status(result.status).json(result.body);
  }
);

router.post(
  '/api/webhooks/payout',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    const parsed = parseSignedJsonWebhook(req, {
      secret: (process.env.PAYOUT_WEBHOOK_SECRET || '').trim(),
      signature: req.headers['x-payout-signature'] || req.headers['x-razorpay-signature'],
      missingMsg: 'Missing payout webhook signature.',
      invalidMsg: 'Invalid payout webhook signature.'
    });
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });

    const info = extractPayoutFields(parsed.payload);
    if (!info.isSettled && !info.isFailed)
      return res.status(200).json({ ok: true, ignored: true, event: info.event });

    const lookup = buildTransferLookup(info.referenceId, info.providerPayoutId);
    if (!lookup)
      return res
        .status(400)
        .json({ error: 'Missing valid payout referenceId or providerPayoutId.' });

    await connectDB();
    const result = await processPayoutWebhookEvent({
      req,
      eventId: resolvePayoutEventId(req, info),
      event: info.event,
      lookup,
      providerPayoutId: info.providerPayoutId,
      failureReason: info.failureReason,
      isSettled: info.isSettled
    });
    return res.status(result.status).json(result.body);
  }
);

export default router;
