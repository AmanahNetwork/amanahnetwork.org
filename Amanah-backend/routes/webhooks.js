import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { recordAudit } from '../utils/auditLogger.js';
import { safeCompare } from '../utils/security.js';
import logger from '../utils/logger.js';

const router = express.Router();

function verifyHmacHex(rawBody, signatureHeader, secret) {
    if (!rawBody || !signatureHeader || !secret) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return safeCompare(expected, String(signatureHeader).trim());
}

function getRawBodyBuffer(req) {
    if (Buffer.isBuffer(req.body)) return req.body;
    if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
    return Buffer.from(JSON.stringify(req.body || ''));
}

function buildTransferLookup(referenceId, providerPayoutId) {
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

router.post(
    '/api/webhooks/razorpay',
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

        // NOTE (AUDIT): webhookevents uniqueness requires running scripts/migrate-indexes.mjs
        // so the { eventId: 1, provider: 1 } unique index declared in models/WebhookEvent.js exists.
        // Fast-ack note: consider offloading email/audit side effects after 200 OK if added later.
        await connectDB();
        const session = await mongoose.startSession();
        try {
            await session.withTransaction(async () => {
                await mongoose.connection.collection('webhookevents').insertOne(
                    { eventId, provider: 'razorpay', event: event.event, createdAt: new Date() },
                    { session }
                );

                if (event.event === 'payment.captured') {
                    const p = event.payload?.payment?.entity;
                    const amountInr = Number(p?.amount) / 100;
                    if (!p?.id || !Number.isFinite(amountInr) || amountInr <= 0) return;

                    await Donation.findOneAndUpdate(
                        { paymentId: p.id },
                        {
                            $setOnInsert: {
                                donorEmail: p.email || 'webhook@razorpay.invalid',
                                donorName: p.notes?.donorName || 'Razorpay Donor',
                                mobileNumber: p.contact || '0000000000',
                                projectTitle: p.notes?.projectTitle || 'General Donation',
                                orderId: p.order_id,
                                paymentId: p.id,
                                currency: p.currency || getOrgConfig().currency
                            },
                            $set: { status: 'CAPTURED', amount: amountInr }
                        },
                        { upsert: true, session }
                    );
                    await TreasuryReserve.findOneAndUpdate(
                        { _id: getOrgConfig().reserveId },
                        { $inc: { balance: amountInr } },
                        { upsert: true, session }
                    );
                    await createLedgerEntry('RECEIVED', p.notes?.donorName || p.id, amountInr, p.id, session);
                }

                if (event.event === 'refund.processed') {
                    const r = event.payload?.refund?.entity;
                    const refundInr = Number(r?.amount) / 100;
                    if (!r?.id || !r?.payment_id || !Number.isFinite(refundInr) || refundInr <= 0) {
                        return;
                    }

                    const existingRefundLedger = await Ledger.findOne({
                        actionType: 'SPENT',
                        transactionId: String(r.id)
                    }).session(session);
                    if (existingRefundLedger) {
                        return;
                    }

                    await Donation.updateOne(
                        { paymentId: r.payment_id },
                        { $set: { status: 'REFUNDED' } },
                        { session }
                    );

                    const debited = await TreasuryReserve.findOneAndUpdate(
                        { _id: getOrgConfig().reserveId, balance: { $gte: refundInr } },
                        { $inc: { balance: -refundInr } },
                        { returnDocument: 'after', session }
                    );
                    if (!debited) {
                        const err = new Error('Insufficient treasury reserve for refund.');
                        err.status = 409;
                        throw err;
                    }

                    await createLedgerEntry('SPENT', `REFUND:${r.payment_id}`, refundInr, r.id, session);
                }
            });
            return res.status(200).json({ received: true });
        } catch (err) {
            if (err?.code === 11000) return res.status(200).json({ received: true, duplicate: true });
            if (err?.status === 409) return res.status(409).json({ error: err.message });
            return res.status(500).json({ error: 'Webhook processing failed.' });
        } finally {
            await session.endSession();
        }
    }
);

router.post(
    '/api/webhooks/payout',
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

        // NOTE (AUDIT): webhookevents uniqueness requires running scripts/migrate-indexes.mjs
        // so the { eventId: 1, provider: 1 } unique index declared in models/WebhookEvent.js exists.
        // Fast-ack note: consider offloading email/audit side effects after 200 OK if added later.
        await connectDB();
        const session = await mongoose.startSession();

        try {
            let outcome = { ok: true, idempotent: true };

            await session.withTransaction(async () => {
                await mongoose.connection.collection('webhookevents').insertOne(
                    { eventId, provider: 'payout', event, createdAt: new Date() },
                    { session }
                );

                const transfer = await TransferAid.findOne(lookup).session(session).lean();
                if (!transfer) {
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

                    // NOTE (AUDIT BUG REPORTED — unchanged pending approval): TransferAidSchema does not
                    // declare a `ledgerRecorded` field, so this check is always truthy (createLedgerEntry
                    // deduplicates via its { actionType, transactionId } unique index).
                    if (!transfer.ledgerRecorded) {
                        await createLedgerEntry('SPENT', transfer.orgName, transfer.amount, transfer._id, session);
                    }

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
                    { _id: 'MAIN_INR' },
                    { $inc: { balance: transfer.amount } },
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

            return res.status(200).json(outcome);
        } catch (err) {
            if (err?.code === 11000) {
                return res.status(200).json({ ok: true, idempotent: true, duplicate: true });
            }
            if (err?.status === 404) {
                return res.status(404).json({ error: err.message });
            }
            logger.error({ err: err?.message || err }, 'Payout webhook reconciliation error');
            return res.status(500).json({ error: 'Payout reconciliation failed.' });
        } finally {
            await session.endSession();
        }
    }
);

export default router;