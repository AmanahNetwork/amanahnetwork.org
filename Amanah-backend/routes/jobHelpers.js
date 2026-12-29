import crypto from 'crypto';
import DeadLetterJob from '../models/DeadLetterJob.js';
import { getRazorpayClient, listRazorpayPayments } from '../services/paymentService.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import { escapeHtml, safeCompare } from '../utils/security.js';
import { recordMetric } from '../utils/metrics.js';
import logger from '../utils/logger.js';

/** @param {unknown} input */
const stripTrailingEquals = (input) => {
  const str = String(input || '');
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 61) end -= 1;
  return str.slice(0, end);
};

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

/** @param {Record<string, unknown>} payload */
const isWithinJwtTimeWindow = (payload) => {
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp < nowSec) return false;
  return !(typeof payload.nbf === 'number' && payload.nbf > nowSec);
};

/**
 * @param {Record<string, unknown> | null | undefined} header
 * @param {Record<string, unknown> | null | undefined} payload
 * @param {NodeBuffer | string} rawBody
 */
const hasValidJwtClaims = (header, payload, rawBody) => {
  if (header?.alg !== 'HS256' || payload?.iss !== 'Upstash') return false;
  if (!isWithinJwtTimeWindow(payload)) return false;
  if (!payload.body) return true;
  const bodyHash = crypto.createHash('sha256').update(rawBody || '').digest('base64url');
  return safeCompare(bodyHash, stripTrailingEquals(payload.body));
};

/**
 * @param {unknown} token
 * @param {string[]} signingKeys
 * @param {NodeBuffer | string} rawBody
 */
const verifyQStashJwt = (token, signingKeys, rawBody) => {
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
};

/** @param {HttpRequest} req */
const extractJobSecret = (req) => {
  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return String(req.headers['x-job-secret'] || bearer || '').trim();
};

/**
 * @param {HttpRequest} req
 * @param {string} cronSecret
 * @param {string[]} qstashKeys
 */
export const isJobAuthorized = (req, cronSecret, qstashKeys) => {
  const upstashSig = req.headers['upstash-signature'];
  const rawBody = Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {});
  if (upstashSig && verifyQStashJwt(upstashSig, qstashKeys, rawBody)) return true;
  const providedSecret = extractJobSecret(req);
  return Boolean(cronSecret && providedSecret) && safeCompare(providedSecret, cronSecret);
};

/**
 * @param {Date} windowStart
 * @param {Date} windowEnd
 */
export const fetchGatewayPayments = async (windowStart, windowEnd) => {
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

/** @param {ReturnType<typeof import('../config/orgConfig.js').getOrgConfig>} org */
export const getAlertRecipient = (org) =>
  (process.env.ALERT_EMAIL || org.governanceEmail || org.contactEmail || '').trim();

/**
 * @param {ReturnType<typeof import('../config/orgConfig.js').getOrgConfig>} org
 * @param {{ ok: boolean, discrepancies: Array<Record<string, unknown>> }} report
 * @param {string | null} gatewayError
 */
export const sendReconcileAlert = async (org, report, gatewayError) => {
  const alertTo = getAlertRecipient(org);
  if ((report.ok && !gatewayError) || !alertTo) return false;
  const errLine = gatewayError ? `<br/>Gateway Error: ${escapeHtml(gatewayError)}` : '';
  const mailRes = await sendMailHelper({
    to: alertTo,
    subject: `[ALERT] Daily Reconciliation Issue - ${org.name}`,
    html: renderOfficialEmailHtml({
      title: `Reconciliation Alert - ${org.name}`,
      preheader: `${report.discrepancies.length} discrepancy(ies) detected.`,
      contentHtml: `<h2 style="color:#991b1b;margin-top:0;">Reconciliation Alert</h2><p>Discrepancies: <strong>${report.discrepancies.length}</strong>${errLine}</p><pre style="font-size:12px;background:#f8fafc;padding:12px;border:1px solid #e2e8f0;overflow:auto;">${escapeHtml(JSON.stringify(report.discrepancies, null, 2))}</pre>`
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
export const recordDeadLetter = async (jobName, req, err, payloadSummary) => {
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
