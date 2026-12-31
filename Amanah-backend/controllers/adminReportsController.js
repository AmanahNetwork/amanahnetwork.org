import Ledger from '../models/Ledger.js';
import Donation from '../models/Donation.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { auditChainHealthCheck } from '../utils/auditChainHealthCheck.js';
import { validateEmailAddress } from '../utils/security.js';
import { sendMailHelper } from '../services/mailService.js';
import {
  buildLedgerEmailPayload,
  buildLedgerQuery,
  collectCustomerExport,
  parsePagination
} from '../services/adminReportService.js';
import logger from '../utils/logger.js';

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function getReserve(req, res) {
  try {
    await connectDB();
    const org = getOrgConfig();
    const reserve = await TreasuryReserve.findById(org.reserveId).lean();
    return res.status(200).json({
      id: org.reserveId,
      currency: reserve?.currency || org.currency,
      balance: reserve?.balance ?? 0,
      updatedAt: reserve?.updatedAt || null
    });
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Reserve fetch error'
    );
    return res.status(500).json({ error: 'Failed to load treasury reserve.' });
  }
}

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function getLedger(req, res) {
  try {
    await connectDB();
    const query = buildLedgerQuery(req.query);
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [items, total] = await Promise.all([
      Ledger.find(query).sort({ timestamp: -1 }).skip(skip).limit(limit).lean(),
      Ledger.countDocuments(query)
    ]);
    return res.status(200).json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
    });
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Ledger fetch error'
    );
    return res.status(500).json({ error: 'Error fetching ledger.' });
  }
}

/** @param {Record<string, unknown>} [matchQuery] */
const aggregateLedgerTotalsMinor = async (matchQuery = {}) => {
  const pipeline = [];
  if (Object.keys(matchQuery).length > 0) pipeline.push({ $match: matchQuery });
  pipeline.push({
    $group: {
      _id: '$actionType',
      totalMinor: { $sum: { $ifNull: ['$amountMinor', { $multiply: ['$amount', 100] }] } }
    }
  });
  const totalsAgg = await Ledger.aggregate(pipeline);
  const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, Math.round(t.totalMinor)]));
  return { receivedMinor: totalsMap.RECEIVED || 0, spentMinor: totalsMap.SPENT || 0 };
};

/** @param {HttpRequest} req */
const pickLedgerEmailInput = (req) => req.validatedBody || req.body || {};

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function sendLedgerEmail(req, res) {
  const { recipientEmail, from, to, actionType } = pickLedgerEmailInput(req);
  const emailCheck = validateEmailAddress(recipientEmail);
  if (!emailCheck.valid || !emailCheck.email) return res.status(400).json({ error: emailCheck.error });

  try {
    await connectDB();
    const query = buildLedgerQuery({ from, to, actionType });
    const [totals, ledgerEntries, totalCount] = await Promise.all([
      aggregateLedgerTotalsMinor(query),
      Ledger.find(query).sort({ timestamp: -1 }).limit(500).lean(),
      Ledger.countDocuments(query)
    ]);
    const totalReceived = totals.receivedMinor / 100;
    const totalSpent = totals.spentMinor / 100;
    const truncated = totalCount > ledgerEntries.length;
    const emailPayload = buildLedgerEmailPayload({
      ledgerEntries,
      totalReceived,
      totalSpent,
      totalCount
    });
    const mailRes = await sendMailHelper({
      to: emailCheck.email,
      replyTo: undefined,
      ...emailPayload
    });
    if (!mailRes.success) {
      return res
        .status(502)
        .json({
          error:
            ('error' in mailRes && mailRes.error) || 'Failed to send ledger email via Resend.'
        });
    }
    return res.status(200).json({
      message: truncated
        ? `Ledger report sent to ${emailCheck.email} (latest ${ledgerEntries.length} of ${totalCount} entries included).`
        : `Ledger report sent successfully to ${emailCheck.email}`,
      truncated,
      includedCount: ledgerEntries.length,
      totalCount
    });
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Send ledger email error'
    );
    return res.status(500).json({ error: 'Failed to send ledger email.' });
  }
}

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function getDonations(req, res) {
  try {
    await connectDB();
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [items, total] = await Promise.all([
      Donation.find().sort({ createdAt: -1 }).skip(skip).limit(limit).select('-__v').lean(),
      Donation.countDocuments()
    ]);
    return res.status(200).json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
    });
  } catch {
    return res.status(500).json({ error: 'Failed to fetch donations.' });
  }
}

/** @type {{ expiresAt: number; payload: Record<string, unknown> | null }} */
let analyticsCache = { expiresAt: 0, payload: null };
const ANALYTICS_CACHE_TTL_MS = 15000;

export const invalidateAnalyticsCache = () => {
  analyticsCache = { expiresAt: 0, payload: null };
};

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function getAnalytics(req, res) {
  try {
    res.setHeader('Cache-Control', 'private, max-age=15');
    const useCache = process.env.NODE_ENV !== 'test';
    if (useCache && analyticsCache.payload && Date.now() < analyticsCache.expiresAt) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(analyticsCache.payload);
    }
    await connectDB();
    const { receivedMinor, spentMinor } = await aggregateLedgerTotalsMinor();
    const payload = {
      totalDonated: receivedMinor / 100,
      totalSpent: spentMinor / 100,
      balance: (receivedMinor - spentMinor) / 100,
      totalDonatedMinor: receivedMinor,
      totalSpentMinor: spentMinor,
      balanceMinor: receivedMinor - spentMinor
    };
    if (useCache) {
      analyticsCache = { expiresAt: Date.now() + ANALYTICS_CACHE_TTL_MS, payload };
    }
    res.setHeader('X-Cache', 'MISS');
    return res.json(payload);
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Analytics route error'
    );
    return res.status(500).json({ error: 'Failed to load analytics data' });
  }
}

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function getAuditChainHealth(req, res) {
  try {
    await connectDB();
    const allowSequenceGaps = req.query.allowSequenceGaps === 'true';
    const result = await auditChainHealthCheck({ allowSequenceGaps });
    return res.status(result.valid ? 200 : 409).json({
      ok: result.valid,
      checkedCount: result.checkedCount,
      allowSequenceGaps,
      errors: result.errors
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : err },
      'Audit chain health check failed'
    );
    return res.status(500).json({ ok: false, error: 'Failed to verify audit chain integrity.' });
  }
}

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function exportCustomerData(req, res) {
  try {
    await connectDB();
    const { auditCounts, payload } = await collectCustomerExport(5000);
    await recordAudit({
      req,
      action: 'DATA_EXPORT',
      actorId: req.user?._id,
      actorEmail: req.user?.email,
      status: 'SUCCESS',
      details: auditCounts
    });
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="export-${new Date().toISOString().slice(0, 10)}.json"`
    );
    return res.status(200).json(payload);
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Customer data export failed'
    );
    return res.status(500).json({ error: 'Failed to export organization data.' });
  }
}
