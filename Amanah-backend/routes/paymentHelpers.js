import crypto from 'crypto';
import Donation from '../models/Donation.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { fromMinorUnits } from '../utils/money.js';
import logger from '../utils/logger.js';

/**
 * Generates a collision-resistant receipt ID (never uses Date.now()).
 * @param {unknown} idempotencyKeyHeader
 */
export const buildOrderReceipt = (idempotencyKeyHeader) => {
  const raw = typeof idempotencyKeyHeader === 'string' ? idempotencyKeyHeader.trim() : '';
  if (raw.length >= 8 && raw.length <= 128) {
    return `rcpt_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;
  }
  return `rcpt_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
};

/**
 * Records a PENDING donation prior to opening Razorpay Checkout so abandoned/tab-closed
 * orders are traceable and reconcilable.
 * @param {{
 *   orderId: string,
 *   donorEmail: string,
 *   donorName: string,
 *   mobileNumber: string,
 *   projectTitle: string,
 *   amount: number,
 *   currency: string
 * }} params
 */
export const recordPendingDonation = async ({
  orderId,
  donorEmail,
  donorName,
  mobileNumber,
  projectTitle,
  amount,
  currency
}) => {
  if (!orderId) return;
  const pendingPaymentId = `pending:${orderId}`;
  try {
    await connectDB();
    await Donation.findOneAndUpdate(
      { paymentId: pendingPaymentId },
      {
        $setOnInsert: {
          orderId,
          paymentId: pendingPaymentId,
          donorEmail,
          donorName,
          mobileNumber,
          projectTitle,
          amount,
          currency,
          status: 'PENDING'
        }
      },
      { upsert: true }
    );
  } catch (err) {
    logger.warn(
      { orderId, err: err instanceof Error ? err.message : String(err) },
      'Pending donation persistence warning'
    );
  }
};

/** @param {string} orderId */
export const clearPendingDonation = async (orderId) => {
  if (!orderId) return;
  try {
    await Donation.deleteOne({ orderId, paymentId: `pending:${orderId}`, status: 'PENDING' });
  } catch (err) {
    logger.warn(
      { orderId, err: err instanceof Error ? err.message : String(err) },
      'Pending donation cleanup warning'
    );
  }
};

/**
 * Non-PII order status lookup for donor payment-return polling.
 * @type {RequestHandler}
 */
export const getPublicOrderStatus = async (req, res) => {
  const orderId = String(req.params?.orderId || '').trim();
  if (!/^order_[A-Za-z0-9]{4,64}$/.test(orderId)) {
    return res.status(400).json({ error: 'Invalid order identifier.' });
  }
  try {
    await connectDB();
    const docs = await Donation.find(
      { orderId },
      { status: 1, amount: 1, amountMinor: 1, currency: 1, paymentId: 1, updatedAt: 1 }
    )
      .sort({ createdAt: -1 })
      .lean();
    if (!docs.length) return res.status(404).json({ error: 'Order not found.' });
    const settled = docs.find((d) => !String(d.paymentId || '').startsWith('pending:'));
    const chosen = settled || docs[0];
    return res.status(200).json({
      orderId,
      status: chosen.status,
      amount:
        typeof chosen.amountMinor === 'number' ? fromMinorUnits(chosen.amountMinor) : chosen.amount,
      currency: chosen.currency || getOrgConfig().currency,
      updatedAt: chosen.updatedAt
    });
  } catch (err) {
    logger.error(
      { orderId, err: err instanceof Error ? err.message : String(err) },
      'Order status lookup error'
    );
    return res.status(500).json({ error: 'Unable to check order status.' });
  }
};
