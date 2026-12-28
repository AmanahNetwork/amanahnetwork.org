import express from 'express';
import crypto from 'crypto';
import AidRequest from '../models/AidRequest.js';
import DeadLetterJob from '../models/DeadLetterJob.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import ReconciliationRun from '../models/ReconciliationRun.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { getRazorpayClient, listRazorpayPayments } from '../services/paymentService.js';
import { computeReconciliationReport } from '../services/reconciliationService.js';
import { AID_REQUEST_WORKFLOW, findSlaBreaches } from '../services/stateMachine.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import { apiLimiter } from '../middleware/rateLimiters.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, safeCompare } from '../utils/security.js';
import { recordMetric } from '../utils/metrics.js';
import logger from '../utils/logger.js';

const router = express.Router();

function stripTrailingEquals(input) {
  const str = String(input || '');
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 61) {
    end -= 1;
  }
  return str.slice(0, end);
}

function verifyQStashJwt(token, signingKeys, rawBody) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  const [headerB64, payloadB64, sigB64] = parts;

  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return false;
  }
  if (header?.alg !== 'HS256') return false;
  if (payload?.iss !== 'Upstash') return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp < nowSec) return false;
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec) return false;

  if (payload.body) {
    const bodyHash = crypto.createHash('sha256').update(rawBody || '').digest('base64url');
    const claimHash = stripTrailingEquals(payload.body);
    if (!safeCompare(bodyHash, claimHash)) return false;
  }

  for (const key of signingKeys) {
    if (!key) continue;
    const expected = crypto
      .createHmac('sha256', key)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');
    if (safeCompare(expected, sigB64)) return true;
  }
  return false;
}

export function verifyJobRequest(req, res, next) {
  const cronSecret = (process.env.CRON_JOB_SECRET || '').trim();
  const qstashCurrent = (process.env.QSTASH_CURRENT_SIGNING_KEY || '').trim();
  const qstashNext = (process.env.QSTASH_NEXT_SIGNING_KEY || '').trim();

  if (!cronSecret && !qstashCurrent) {
    return res.status(503).json({ error: 'Background job authentication is not configured.' });
  }

  const upstashSig = req.headers['upstash-signature'];
  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const providedSecret = String(req.headers['x-job-secret'] || bearerToken || '').trim();
  const rawBody = Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {});

  const qstashKeys = [qstashCurrent, qstashNext].filter(Boolean);
  const qstashOk = qstashKeys.length > 0 && Boolean(upstashSig) && verifyQStashJwt(upstashSig, qstashKeys, rawBody);
  const cronOk = Boolean(cronSecret) && Boolean(providedSecret) && safeCompare(providedSecret, cronSecret);

  if (qstashOk || cronOk) {
    return next();
  }

  return res.status(401).json({
    error: upstashSig ? 'Invalid QStash signature.' : 'Unauthorized background job invocation.'
  });
}

router.post('/api/jobs/reconcile', apiLimiter, verifyJobRequest, async (req, res) => {
  try {
    await connectDB();
    const org = getOrgConfig();
    const lookbackHours = Math.min(168, Math.max(1, Number(req.body?.lookbackHours) || 24));
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - lookbackHours * 60 * 60 * 1000);

    const [totalsAgg, reserveDoc, dbDonations] = await Promise.all([
      Ledger.aggregate([{ $group: { _id: '$actionType', total: { $sum: '$amount' } } }]),
      TreasuryReserve.findById(org.reserveId).lean(),
      Donation.find({ createdAt: { $gte: windowStart, $lte: windowEnd } }).lean()
    ]);

    const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, t.total]));
    const totalReceived = totalsMap.RECEIVED || 0;
    const totalSpent = totalsMap.SPENT || 0;
    const reserveBalance = reserveDoc?.balance ?? 0;

    let gatewayPayments = [];
    let gatewayError = null;
    const razorpay = getRazorpayClient();
    if (razorpay) {
      try {
        const resp = await listRazorpayPayments({
          from: Math.floor(windowStart.getTime() / 1000),
          to: Math.floor(windowEnd.getTime() / 1000),
          count: 100
        });
        gatewayPayments = Array.isArray(resp?.items) ? resp.items : [];
      } catch (err) {
        gatewayError = err?.message || 'Razorpay payments.all failed';
        logger.error({ err: gatewayError }, 'Reconciliation gateway fetch failed');
      }
    } else {
      gatewayError = 'Razorpay not configured';
    }

    const report = computeReconciliationReport({
      totalReceived,
      totalSpent,
      reserveBalance,
      gatewayPayments,
      dbDonations
    });

    let alertSent = false;
    const alertTo = (process.env.ALERT_EMAIL || org.governanceEmail || org.contactEmail || '').trim();
    if ((!report.ok || gatewayError) && alertTo) {
      const mailRes = await sendMailHelper({
        to: alertTo,
        subject: `[ALERT] Daily Reconciliation Issue - ${org.name}`,
        html: renderOfficialEmailHtml({
          title: `Reconciliation Alert - ${org.name}`,
          preheader: `${report.discrepancies.length} discrepancy(ies) detected.`,
          contentHtml: `<h2 style="color:#991b1b;margin-top:0;">Reconciliation Alert</h2><p>Discrepancies: <strong>${report.discrepancies.length}</strong>${gatewayError ? `<br/>Gateway Error: ${escapeHtml(gatewayError)}` : ''}</p><pre style="font-size:12px;background:#f8fafc;padding:12px;border:1px solid #e2e8f0;overflow:auto;">${escapeHtml(JSON.stringify(report.discrepancies, null, 2))}</pre>`
        }),
        text: `Reconciliation discrepancies: ${report.discrepancies.length}. Gateway error: ${gatewayError || 'none'}.`
      });
      alertSent = Boolean(mailRes?.success);
    }

    const saved = await ReconciliationRun.create({
      ok: report.ok && !gatewayError,
      windowStart,
      windowEnd,
      checkedGatewayPayments: report.checkedGatewayPayments,
      checkedDbDonations: report.checkedDbDonations,
      invariant: report.invariant,
      discrepancies: report.discrepancies,
      gatewayError,
      alertSent
    });

    await recordAudit({
      req,
      action: 'DAILY_RECONCILIATION',
      actorRole: 'SYSTEM',
      targetResource: String(saved._id),
      status: saved.ok ? 'SUCCESS' : 'FAILED',
      details: { discrepancyCount: report.discrepancies.length, gatewayError, alertSent }
    });

    recordMetric(
      'reconciliation_run_completed',
      saved.ok ? 1 : 0,
      { discrepancyCount: report.discrepancies.length, drift: report.invariant?.drift ?? 0 },
      req.id
    );

    return res.status(200).json({
      runId: saved._id,
      ok: saved.ok,
      gatewayError,
      alertSent,
      invariant: report.invariant,
      discrepancies: report.discrepancies
    });
  } catch (err) {
    logger.error({ requestId: req.id, err: err?.message || err }, 'Daily reconciliation job error');
    recordMetric('job_dead_lettered', 1, { jobName: 'reconcile' }, req.id);
    await DeadLetterJob.create({
      jobName: 'reconcile',
      requestId: req.id || null,
      errorMessage: String(err?.message || err).slice(0, 1000),
      payloadSummary: { lookbackHours: req.body?.lookbackHours ?? 24 }
    }).catch(() => {});
    return res.status(500).json({ error: 'Reconciliation job failed.' });
  }
});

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

    const breaches = findSlaBreaches(active, AID_REQUEST_WORKFLOW, Date.now());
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

    const alertTo = (process.env.ALERT_EMAIL || org.governanceEmail || org.contactEmail || '').trim();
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
    return res.status(200).json({ checked: active.length, escalatedCount: escalated.length, escalated });
  } catch (err) {
    logger.error({ requestId: req.id, err: err?.message || err }, 'SLA escalation job error');
    recordMetric('job_dead_lettered', 1, { jobName: 'sla-escalate' }, req.id);
    await DeadLetterJob.create({
      jobName: 'sla-escalate',
      requestId: req.id || null,
      errorMessage: String(err?.message || err).slice(0, 1000),
      payloadSummary: {}
    }).catch(() => {});
    return res.status(500).json({ error: 'SLA escalation job failed.' });
  }
});

export default router;
