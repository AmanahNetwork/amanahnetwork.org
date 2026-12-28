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

router.post(
  '/api/webhooks/razorpay',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    const secret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    const signature = String(req.headers['x-razorpay-signature'] || '');
    if (!secret || !signature) {
      return res.status(400).json({ error: 'Missing webhook signature.' });
    }

    const rawBody = getRawBodyBuffer(req);
    if (!verifyHmacHex(rawBody, signature, secret)) {
      return res.status(401).json({ error: 'Invalid webhook signature.' });
    }

    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }

    const eventId = req.headers['x-razorpay-event-id'] || event?.payload?.payment?.entity?.id;
    if (!eventId) {
      return res.status(400).json({ error: 'Missing event identifier.' });
    }

    await connectDB();
    const result = await processRazorpayWebhookEvent({ eventId, event });
    return res.status(result.status).json(result.body);
  }
);

router.post(
  '/api/webhooks/payout',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    const secret = (process.env.PAYOUT_WEBHOOK_SECRET || '').trim();
    const signature = req.headers['x-payout-signature'] || req.headers['x-razorpay-signature'];
    if (!secret || !signature) {
      return res.status(400).json({ error: 'Missing payout webhook signature.' });
    }

    const rawBody = getRawBodyBuffer(req);
    if (!verifyHmacHex(rawBody, signature, secret)) {
      return res.status(401).json({ error: 'Invalid payout webhook signature.' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }

    const event = payload?.event || '';
    const payout = payload?.payload?.payout?.entity || payload?.payout || {};
    const providerPayoutId = payout.id || payload?.providerPayoutId || null;
    const referenceId = payout.reference_id || payload?.referenceId || payload?.transactionId || null;
    const failureReason =
      payout.error_description || payout.failure_reason || payload?.failureReason || 'PAYOUT_FAILED';

    const isSettled = event.includes('processed') || event === 'payout.settled';
    const isFailed = event.includes('failed') || event.includes('reversed') || event === 'payout.rejected';
    if (!isSettled && !isFailed) {
      return res.status(200).json({ ok: true, ignored: true, event });
    }

    const lookup = buildTransferLookup(referenceId, providerPayoutId);
    if (!lookup) {
      return res.status(400).json({ error: 'Missing valid payout referenceId or providerPayoutId.' });
    }

    const eventId =
      req.headers['x-payout-event-id'] ||
      req.headers['x-razorpay-event-id'] ||
      `${event}:${providerPayoutId || referenceId}`;

    await connectDB();
    const result = await processPayoutWebhookEvent({
      req,
      eventId,
      event,
      lookup,
      providerPayoutId,
      failureReason,
      isSettled
    });
    return res.status(result.status).json(result.body);
  }
);

export default router;
