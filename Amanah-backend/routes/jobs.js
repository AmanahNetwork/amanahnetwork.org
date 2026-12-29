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

/** @param {unknown} input */
function stripTrailingEquals(input) {
  const str = String(input || '');
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 61) end -= 1;
  return str.slice(0, end);
}

/** @param {unknown} token */
const decodeJwtParts = (token) => {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    return {
      headerB64: parts[0],
      payloadB64: parts[1],
      sigB64: parts[2],
      header: JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')),
      payload: JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    };
  } catch {
    return null;
  }
};

/**
 * @param {Record<string, unknown> | null | undefined} header
 * @param {Record<string, unknown> | null | undefined} payload
 * @param {NodeBuffer | string} rawBody
 */
const hasValidJwtClaims = (header, payload, rawBody) => {
  if (header?.alg !== 'HS256' || payload?.iss !== 'Upstash') return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp < nowSec) return false;
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec) return false;
  if (!payload.body) return true;
  const bodyHash = crypto
    .createHash('sha256')
    .update(rawBody || '')
    .digest('base64url');
  return safeCompare(bodyHash, stripTrailingEquals(payload.body));
};

/**
 * @param {unknown} token
 * @param {string[]} signingKeys
 * @param {NodeBuffer | string} rawBody
 */
function verifyQStashJwt(token, signingKeys, rawBody) {
  const decoded = decodeJwtParts(token);
  if (!decoded || !hasValidJwtClaims(decoded.header, decoded.payload, rawBody)) return false;
  return signingKeys.some((key) => {
    if (!key) return false;
    const expected = crypto
      .createHmac('sha256', key)
      .update(`${decoded.headerB64}.${decoded.payloadB64}`)
      .digest('base64url');
    return safeCompare(expected, decoded.sigB64);
  });
}

/** @param {HttpRequest} req */
const extractJobSecret = (req) => {
  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return String(req.headers['x-job-secret'] || bearer || '').trim();
};

/** @type {RequestHandler} */
export function verifyJobRequest(req, res, next) {
  const cronSecret = (process.env.CRON_JOB_SECRET || '').trim();
  const qstashKeys = [process.env.QSTASH_CURRENT_SIGNING_KEY, process.env.QSTASH_NEXT_SIGNING_KEY]
    .map((k) => (k || '').trim())
    .filter(Boolean);

  if (!cronSecret && qstashKeys.length === 0) {
    return res.status(503).json({ error: 'Background job authentication is not configured.' });
  }

  const upstashSig = req.headers['upstash-signature'];
  const rawBody = Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {});
  const qstashOk = Boolean(upstashSig) && verifyQStashJwt(upstashSig, qstashKeys, rawBody);
  const providedSecret = extractJobSecret(req);
  const cronOk = Boolean(cronSecret && providedSecret) && safeCompare(providedSecret, cronSecret);

  if (qstashOk || cronOk) return next();
  return res.status(401).json({
    error: upstashSig ? 'Invalid QStash signature.' : 'Unauthorized background job invocation.'
  });
}

/**
 * @param {Date} windowStart
 * @param {Date} windowEnd
 */
const fetchGatewayPayments = async (windowStart, windowEnd) => {
  if (!getRazorpayClient()) return { gatewayPayments: [], gatewayError: 'Razorpay not configured' };
  try {
    const resp = await listRazorpayPayments({
      from: Math.floor(windowStart.getTime() / 1000),
      to: Math.floor(windowEnd.getTime() / 1000),
      count: 100
    });
    return { gatewayPayments: Array.isArray(resp?.items) ? resp.items : [], gatewayError: null };
  } catch (err) {
    const msg = (err instanceof Error && err.message) || 'Razorpay payments.all failed';
    logger.error({ err: msg }, 'Reconciliation gateway fetch failed');
    return { gatewayPayments: [], gatewayError: msg };
  }
};

/** @param {ReturnType<typeof getOrgConfig>} org */
const getAlertRecipient = (org) =>
  (process.env.ALERT_EMAIL || org.governanceEmail || org.contactEmail || '').trim();

/**
 * @param {ReturnType<typeof getOrgConfig>} org
 * @param {{ ok: boolean, discrepancies: Array<Record<string, unknown>> }} report
 * @param {string | null} gatewayError
 */
const sendReconcileAlert = async (org, report, gatewayError) => {
  const alertTo = getAlertRecipient(org);
  if ((report.ok && !gatewayError) || !alertTo) return false;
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
  return Boolean(mailRes?.success);
};

/**
 * @param {string} jobName
 * @param {HttpRequest} req
 * @param {unknown} err
 * @param {Record<string, unknown>} payloadSummary
 */
const recordDeadLetter = async (jobName, req, err, payloadSummary) => {
  const errMsg = err instanceof Error ? err.message : String(err);
  logger.error({ requestId: req.id, err: errMsg }, `${jobName} job error`);
  recordMetric('job_dead_lettered', 1, { jobName }, req.id);
  await DeadLetterJob.create({
    jobName,
    requestId: req.id || null,
    errorMessage: errMsg.slice(0, 1000),
    payloadSummary
  }).catch(() => {});
};

router.post('/api/jobs/reconcile', apiLimiter, verifyJobRequest, async (req, res) => {
  try {
    await connectDB();
    const org = getOrgConfig();
    const lookbackHours = Math.min(168, Math.max(1, Number(req.body?.lookbackHours) || 24));
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd.getTime() - lookbackHours * 60 * 60 * 1000);

    const [totalsAgg, reserveDoc, dbDonations, gateway] = await Promise.all([
      Ledger.aggregate([{ $group: { _id: '$actionType', total: { $sum: '$amount' } } }]),
      TreasuryReserve.findById(org.reserveId).lean(),
      Donation.find({ createdAt: { $gte: windowStart, $lte: windowEnd } }).lean(),
      fetchGatewayPayments(windowStart, windowEnd)
    ]);

    const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, t.total]));
    const report = computeReconciliationReport({
      totalReceived: totalsMap.RECEIVED || 0,
      totalSpent: totalsMap.SPENT || 0,
      reserveBalance: reserveDoc?.balance ?? 0,
      gatewayPayments: /** @type {Array<Record<string, unknown>>} */ (gateway.gatewayPayments),
      dbDonations
    });
    const alertSent = await sendReconcileAlert(org, report, gateway.gatewayError);
    const saved = await ReconciliationRun.create({
      ok: report.ok && !gateway.gatewayError,
      windowStart,
      windowEnd,
      checkedGatewayPayments: report.checkedGatewayPayments,
      checkedDbDonations: report.checkedDbDonations,
      invariant: report.invariant,
      discrepancies: report.discrepancies,
      gatewayError: gateway.gatewayError,
      alertSent
    });

    await recordAudit({
      req,
      action: 'DAILY_RECONCILIATION',
      actorRole: 'SYSTEM',
      targetResource: String(saved._id),
      status: saved.ok ? 'SUCCESS' : 'FAILED',
      details: {
        discrepancyCount: report.discrepancies.length,
        gatewayError: gateway.gatewayError,
        alertSent
      }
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
      gatewayError: gateway.gatewayError,
      alertSent,
      invariant: report.invariant,
      discrepancies: report.discrepancies
    });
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

export default router;
