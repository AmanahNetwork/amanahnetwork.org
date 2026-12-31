import express from 'express';
import AidRequest from '../models/AidRequest.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import ReconciliationRun from '../models/ReconciliationRun.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { computeReconciliationReport } from '../services/reconciliationService.js';
import { AID_REQUEST_WORKFLOW, findSlaBreaches } from '../services/stateMachine.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import { apiLimiter } from '../middleware/rateLimiters.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml } from '../utils/security.js';
import { recordMetric } from '../utils/metrics.js';
import {
  fetchGatewayPayments,
  getAlertRecipient,
  isJobAuthorized,
  recordDeadLetter,
  sendReconcileAlert
} from './jobHelpers.js';

const router = express.Router();

/** @type {RequestHandler} */
export function verifyJobRequest(req, res, next) {
  const cronSecret = (process.env.CRON_JOB_SECRET || '').trim();
  const qstashKeys = [process.env.QSTASH_CURRENT_SIGNING_KEY, process.env.QSTASH_NEXT_SIGNING_KEY]
    .map((k) => (k || '').trim())
    .filter(Boolean);
  if (!cronSecret && qstashKeys.length === 0) {
    return res.status(503).json({ error: 'Background job authentication is not configured.' });
  }
  if (isJobAuthorized(req, cronSecret, qstashKeys)) return next();
  return res.status(401).json({
    error: req.headers['upstash-signature']
      ? 'Invalid QStash signature.'
      : 'Unauthorized background job invocation.'
  });
}

/**
 * @param {HttpRequest} req
 * @param {Date} windowStart
 * @param {Date} windowEnd
 * @param {ReturnType<typeof computeReconciliationReport>} report
 * @param {{ gatewayError: string | null, alertSent: boolean }} meta
 */
const saveReconciliationOutcome = async (req, windowStart, windowEnd, report, meta) => {
  const ok = report.ok && !meta.gatewayError;
  const saved = await ReconciliationRun.create({
    ok,
    windowStart,
    windowEnd,
    checkedGatewayPayments: report.checkedGatewayPayments,
    checkedDbDonations: report.checkedDbDonations,
    invariant: report.invariant,
    discrepancies: report.discrepancies,
    gatewayError: meta.gatewayError,
    alertSent: meta.alertSent
  });
  await recordAudit({
    req,
    action: 'DAILY_RECONCILIATION',
    actorRole: 'SYSTEM',
    targetResource: String(saved._id),
    status: ok ? 'SUCCESS' : 'FAILED',
    details: {
      discrepancyCount: report.discrepancies.length,
      gatewayError: meta.gatewayError,
      alertSent: meta.alertSent
    }
  });
  recordMetric(
    'reconciliation_run_completed',
    ok ? 1 : 0,
    { discrepancyCount: report.discrepancies.length, drift: report.invariant?.drift ?? 0 },
    req.id
  );
  return {
    runId: saved._id,
    ok,
    gatewayError: meta.gatewayError,
    alertSent: meta.alertSent,
    invariant: report.invariant,
    discrepancies: report.discrepancies
  };
};

/** @param {HttpRequest} req */
const runReconciliation = async (req) => {
  await connectDB();
  const org = getOrgConfig();
  const lookbackHours = Math.min(168, Math.max(1, Number(req.body?.lookbackHours) || 24));
  const windowEnd = new Date();
  const windowStart = new Date(windowEnd.getTime() - lookbackHours * 60 * 60 * 1000);
  const [totalsAgg, reserveDoc, dbDonations, gateway] = await Promise.all([
    Ledger.aggregate([
      {
        $group: {
          _id: '$actionType',
          totalMinor: { $sum: { $ifNull: ['$amountMinor', { $multiply: ['$amount', 100] }] } }
        }
      }
    ]),
    TreasuryReserve.findById(org.reserveId).lean(),
    Donation.find({ createdAt: { $gte: windowStart, $lte: windowEnd } }).lean(),
    fetchGatewayPayments(windowStart, windowEnd)
  ]);
  const totalsMap = Object.fromEntries(
    totalsAgg.map((t) => [t._id, Math.round(Number(t.totalMinor || 0))])
  );
  const report = computeReconciliationReport({
    totalReceived: (totalsMap.RECEIVED || 0) / 100,
    totalSpent: (totalsMap.SPENT || 0) / 100,
    reserveBalance: reserveDoc?.balance ?? 0,
    gatewayPayments: /** @type {Array<Record<string, unknown>>} */ (gateway.gatewayPayments),
    dbDonations
  });
  const alertSent = await sendReconcileAlert(org, report, gateway.gatewayError);
  return saveReconciliationOutcome(req, windowStart, windowEnd, report, {
    gatewayError: gateway.gatewayError,
    alertSent
  });
};

router.post('/api/jobs/reconcile', apiLimiter, verifyJobRequest, async (req, res) => {
  try {
    return res.status(200).json(await runReconciliation(req));
  } catch (err) {
    await recordDeadLetter('reconcile', req, err, { lookbackHours: req.body?.lookbackHours ?? 24 });
    return res.status(500).json({ error: 'Reconciliation job failed.' });
  }
});

/**
 * @param {HttpRequest} req
 * @param {Array<{ id: string, status: string, ageHours: number, slaHours: number }>} breaches
 */
const claimEscalatedBreaches = async (req, breaches) => {
  const escalated = [];
  const now = new Date();
  for (const breach of breaches) {
    const claimed = await AidRequest.findOneAndUpdate(
      { _id: breach.id, slaEscalatedAt: null, status: breach.status },
      { $set: { slaEscalatedAt: now } },
      { returnDocument: 'after' }
    ).lean();
    if (!claimed) continue;
    escalated.push(breach);
    await recordAudit({
      req,
      action: 'SLA_ESCALATED',
      actorRole: 'SYSTEM',
      targetResource: breach.id,
      status: 'SUCCESS',
      details: breach
    });
  }
  return escalated;
};

router.post('/api/jobs/sla-escalate', apiLimiter, verifyJobRequest, async (req, res) => {
  try {
    await connectDB();
    const org = getOrgConfig();
    const active = await AidRequest.find({
      status: { $in: ['PENDING', 'UNDER_REVIEW', 'APPROVED'] },
      slaEscalatedAt: null
    })
      .limit(500)
      .lean();
    const escalated = await claimEscalatedBreaches(
      req,
      findSlaBreaches(active, AID_REQUEST_WORKFLOW, Date.now())
    );
    const alertTo = getAlertRecipient(org);
    if (escalated.length > 0 && alertTo) {
      await sendMailHelper({
        to: alertTo,
        subject: `[SLA ESCALATION] ${escalated.length} overdue aid request(s) - ${org.name}`,
        html: renderOfficialEmailHtml({
          title: `SLA Escalation Notice - ${org.name}`,
          preheader: `${escalated.length} aid request(s) exceeded SLA deadlines.`,
          contentHtml: `<h2 style="color:#92400e;margin-top:0;">SLA Escalation</h2><p>${escalated.length} request(s) exceeded their review/disbursement SLA:</p><pre style="font-size:12px;background:#f8fafc;padding:12px;border:1px solid #e2e8f0;">${escapeHtml(JSON.stringify(escalated, null, 2))}</pre>`
        }),
        text: `${escalated.length} aid request(s) exceeded SLA deadlines.`
      });
    }
    recordMetric('sla_escalated_count', escalated.length, { checked: active.length }, req.id);
    return res
      .status(200)
      .json({ checked: active.length, escalatedCount: escalated.length, escalated });
  } catch (err) {
    await recordDeadLetter('sla-escalate', req, err, {});
    return res.status(500).json({ error: 'SLA escalation job failed.' });
  }
});

router.post(
  '/api/jobs/expire-pending-donations',
  apiLimiter,
  verifyJobRequest,
  async (req, res) => {
    try {
      await connectDB();
      const ttlRaw = Number(process.env.PENDING_DONATION_TTL_MINUTES || 60);
      const ttlMinutes = Number.isFinite(ttlRaw) && ttlRaw >= 5 ? Math.floor(ttlRaw) : 60;
      const cutoff = new Date(Date.now() - ttlMinutes * 60 * 1000);
      const result = await Donation.updateMany(
        { status: 'PENDING', paymentId: /^pending:/, createdAt: { $lte: cutoff } },
        { $set: { status: 'FAILED' } }
      );
      const expiredCount = result.modifiedCount ?? 0;
      recordMetric('pending_donations_expired', expiredCount, { ttlMinutes }, req.id);
      return res.status(200).json({ expiredCount, ttlMinutes });
    } catch (err) {
      await recordDeadLetter('expire-pending-donations', req, err, {});
      return res.status(500).json({ error: 'Pending donation expiry job failed.' });
    }
  }
);

export default router;
