import jwt from 'jsonwebtoken';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import Ledger from '../models/Ledger.js';
import Donation from '../models/Donation.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { getSecureCookieOptions } from '../config/env.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { recordAudit } from '../utils/auditLogger.js';
import { auditChainHealthCheck } from '../utils/auditChainHealthCheck.js';
import { validateEmailAddress } from '../utils/security.js';
import { sendMailHelper } from '../services/mailService.js';
import { verifyAdminStepUp } from '../services/mfaService.js';
import { consumeRecoveryCode, issueAgentRecoveryCodes } from '../services/mfaRecoveryService.js';
import {
  buildLedgerEmailPayload,
  buildLedgerQuery,
  collectCustomerExport,
  parsePagination
} from '../services/adminReportService.js';
import logger from '../utils/logger.js';

const VAULT_STEP_UP_MS = 10 * 60 * 1000;
const PASSWORD_POLICY = /^(?=.*[A-Z])(?=.*[@$!%*?&#^()_+\-=[\]{};':"\\|,.<>/?]).{12,}$/;

const normalizeEmail = (rawEmail) => {
  if (typeof rawEmail !== 'string') return '';
  const emailCheck = validateEmailAddress(rawEmail.trim());
  return emailCheck?.valid && emailCheck.email
    ? String(emailCheck.email).trim().toLowerCase()
    : rawEmail.trim().toLowerCase();
};

const mintVaultCookies = (res, adminId, method, tokenVersion = 0) => {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    return { ok: false, status: 500, error: 'Server Configuration Error: JWT_SECRET missing' };
  }
  const subjectId = String(adminId);
  const stepUpExp = Math.floor((Date.now() + VAULT_STEP_UP_MS) / 1000);
  const token = jwt.sign(
    {
      id: subjectId,
      role: 'ADMIN',
      vaultUnlocked: true,
      authMethod: method,
      stepUpExp,
      tv: tokenVersion
    },
    jwtSecret,
    { expiresIn: '1h' }
  );
  const stepUpToken = jwt.sign(
    { sub: subjectId, purpose: 'vault_step_up', authMethod: method },
    jwtSecret,
    { expiresIn: '10m' }
  );
  res.cookie('token', token, getSecureCookieOptions(3600000));
  res.cookie('stepUpToken', stepUpToken, getSecureCookieOptions(VAULT_STEP_UP_MS));
  return { ok: true, stepUpExp };
};

export async function enrollAgent(req, res) {
  const { name, email, password, kyc } = req.validatedBody || req.body || {};
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });
  const cleanEmail = normalizeEmail(emailCheck.email);

  if (!password || !PASSWORD_POLICY.test(password)) {
    return res.status(400).json({
      error:
        'Password must be at least 12 characters long, contain at least 1 uppercase letter (A-Z), and 1 special character (e.g. @, #, !).'
    });
  }

  try {
    await connectDB();
    const otpRecord = await OtpVerification.findOne({
      email: cleanEmail,
      verified: true,
      expiresAt: { $gt: new Date() }
    });
    if (!otpRecord) return res.status(401).json({ error: 'Email not verified via OTP' });

    await new AuthorizedAgent({
      name: String(name).trim(),
      email: cleanEmail,
      password,
      kyc: kyc && typeof kyc === 'object' ? kyc : {}
    }).save();
    await OtpVerification.deleteMany({ email: cleanEmail });
    await recordAudit({
      req,
      action: 'ENROLL_AGENT',
      actorId: req.user?._id,
      actorEmail: req.user?.email,
      targetResource: cleanEmail,
      status: 'SUCCESS'
    });
    return res.status(201).json({ message: 'Agent enrolled successfully.' });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Agent enrollment error');
    if (error?.code === 11000)
      return res
        .status(409)
        .json({ error: 'Enrollment failed. Email already exists in the system.' });
    return res.status(400).json({ error: 'Enrollment failed.' });
  }
}

const resolveApproveTarget = ({ agentId, email }) => {
  const validAgentId =
    typeof agentId === 'string' && /^[0-9a-fA-F]{24}$/.test(agentId.trim()) ? agentId.trim() : '';
  if (validAgentId) return { ok: true, filter: { _id: { $eq: validAgentId } } };
  if (!email) return { ok: false, error: 'Provide either agentId or email to approve an agent.' };
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) return { ok: false, error: emailCheck.error };
  return { ok: true, filter: { email: { $eq: normalizeEmail(emailCheck.email) } } };
};

export async function approveAgent(req, res) {
  const target = resolveApproveTarget(req.validatedBody || req.body || {});
  if (!target.ok) return res.status(400).json({ error: target.error });

  try {
    await connectDB();
    const agent = await AuthorizedAgent.findOne(target.filter);
    if (!agent) return res.status(404).json({ error: 'Authorized agent not found.' });
    const summary = { id: agent._id, name: agent.name, email: agent.email, isVerified: true };
    if (agent.isVerified)
      return res.status(200).json({ message: 'Agent is already verified.', agent: summary });
    agent.isVerified = true;
    agent.failedLoginAttempts = 0;
    agent.lockUntil = null;
    await agent.save();
    await recordAudit({
      req,
      action: 'APPROVE_AGENT',
      actorId: req.user?._id,
      actorEmail: req.user?.email,
      targetResource: agent.email,
      status: 'SUCCESS',
      details: { agentId: String(agent._id) }
    });
    return res
      .status(200)
      .json({ message: 'Agent account verified and approved for login.', agent: summary });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Approve agent error');
    return res.status(500).json({ error: 'Failed to approve agent account.' });
  }
}

const verifyVaultFactor = async ({ identity, totpCode, recoveryCode }) => {
  if (recoveryCode) {
    const res = await consumeRecoveryCode({ ...identity, recoveryCode });
    return { ...res, failureMsg: 'Invalid or used recovery code.' };
  }
  const res = await verifyAdminStepUp({ ...identity, totpCode });
  return { ...res, failureMsg: 'Invalid or expired TOTP code.' };
};

const parseVaultFactors = (body = {}) => {
  const totpCode = typeof body.totpCode === 'string' ? body.totpCode.replace(/\s+/g, '') : '';
  const recoveryCode = typeof body.recoveryCode === 'string' ? body.recoveryCode.trim() : '';
  return { totpCode, recoveryCode, hasFactor: Boolean(totpCode || recoveryCode) };
};

const finalizeVaultUnlock = async (req, res, verified) => {
  const method = verified.method || 'totp';
  const agentRecord = await AuthorizedAgent.findById(verified.adminId)
    .select('tokenVersion')
    .lean();
  const minted = mintVaultCookies(res, verified.adminId, method, agentRecord?.tokenVersion ?? 0);
  if (!minted.ok) return res.status(minted.status).json({ error: minted.error });
  const csrfToken = issueCsrfToken(req, res, { rotate: true });
  const extra = method === 'recovery_code' ? { remainingCodes: verified.remainingCodes } : {};
  await recordAudit({
    req,
    action: 'VAULT_UNLOCKED',
    actorId: verified.adminId,
    status: 'SUCCESS',
    details: { method, ...extra }
  });
  return res
    .status(200)
    .json({ unlocked: true, method, stepUpExp: minted.stepUpExp, csrfToken, ...extra });
};

export async function verifyVault(req, res) {
  const { totpCode, recoveryCode, hasFactor } = parseVaultFactors(req.body);
  if (!hasFactor)
    return res
      .status(400)
      .json({ error: 'A valid 6-digit TOTP code or recovery code is required.' });
  try {
    await connectDB();
    const identity = {
      adminId: req.user?._id || req.admin?.id,
      email: req.body?.email || req.user?.email
    };
    const verified = await verifyVaultFactor({ identity, totpCode, recoveryCode });
    if (!verified?.ok || !verified?.adminId) {
      await recordAudit({
        req,
        action: 'VAULT_UNLOCKED',
        status: 'FAILED',
        details: { reason: verified?.reason || 'Step-up failed' }
      });
      return res.status(401).json({ error: verified.failureMsg });
    }
    return finalizeVaultUnlock(req, res, verified);
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Verify vault error');
    return res.status(500).json({ error: 'Failed to verify vault step-up.' });
  }
}

export async function regenerateRecoveryCodes(req, res) {
  try {
    await connectDB();
    const result = await issueAgentRecoveryCodes({
      adminId: req.user?._id,
      email: req.user?.email
    });
    if (!result.ok) return res.status(404).json({ error: result.reason });
    await recordAudit({
      req,
      action: 'MFA_RECOVERY_CODES_ROTATED',
      actorId: result.adminId,
      status: 'SUCCESS',
      details: { count: result.count }
    });
    return res.status(200).json({
      recoveryCodes: result.recoveryCodes,
      count: result.count,
      warning: 'Store these single-use recovery codes securely. They will not be shown again.'
    });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Recovery code rotation error');
    return res.status(500).json({ error: 'Failed to generate recovery codes.' });
  }
}

export function checkAccess(req, res) {
  res.status(200).json({ authorized: true, user: { id: req.user?._id, role: req.user?.role } });
}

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
    logger.error({ err: error?.message || error }, 'Reserve fetch error');
    return res.status(500).json({ error: 'Failed to load treasury reserve.' });
  }
}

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
    logger.error({ err: error?.message || error }, 'Ledger fetch error');
    return res.status(500).json({ error: 'Error fetching ledger.' });
  }
}

export async function sendLedgerEmail(req, res) {
  const { recipientEmail, from, to, actionType } = req.body || {};
  const emailCheck = validateEmailAddress(recipientEmail);
  if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

  try {
    await connectDB();
    const query = buildLedgerQuery({ from, to, actionType });
    const [totalsAgg, ledgerEntries, totalCount] = await Promise.all([
      Ledger.aggregate([
        { $match: query },
        {
          $group: {
            _id: '$actionType',
            totalMinor: { $sum: { $ifNull: ['$amountMinor', { $multiply: ['$amount', 100] }] } }
          }
        }
      ]),
      Ledger.find(query).sort({ timestamp: -1 }).limit(500).lean(),
      Ledger.countDocuments(query)
    ]);
    const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, Math.round(t.totalMinor)]));
    const totalReceived = (totalsMap.RECEIVED || 0) / 100;
    const totalSpent = (totalsMap.SPENT || 0) / 100;
    const truncated = totalCount > ledgerEntries.length;
    const emailPayload = buildLedgerEmailPayload({
      ledgerEntries,
      totalReceived,
      totalSpent,
      totalCount
    });
    const mailRes = await sendMailHelper({ to: emailCheck.email, ...emailPayload });
    if (!mailRes.success)
      return res
        .status(502)
        .json({ error: mailRes.error || 'Failed to send ledger email via Resend.' });
    return res.status(200).json({
      message: truncated
        ? `Ledger report sent to ${emailCheck.email} (latest ${ledgerEntries.length} of ${totalCount} entries included).`
        : `Ledger report sent successfully to ${emailCheck.email}`,
      truncated,
      includedCount: ledgerEntries.length,
      totalCount
    });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Send ledger email error');
    return res.status(500).json({ error: 'Failed to send ledger email.' });
  }
}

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

let analyticsCache = { expiresAt: 0, payload: null };
const ANALYTICS_CACHE_TTL_MS = 15000;

export const invalidateAnalyticsCache = () => {
  analyticsCache = { expiresAt: 0, payload: null };
};

export async function getAnalytics(req, res) {
  try {
    const useCache = process.env.NODE_ENV !== 'test';
    if (useCache && analyticsCache.payload && Date.now() < analyticsCache.expiresAt) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(analyticsCache.payload);
    }
    await connectDB();
    const totalsAgg = await Ledger.aggregate([
      {
        $group: {
          _id: '$actionType',
          totalMinor: { $sum: { $ifNull: ['$amountMinor', { $multiply: ['$amount', 100] }] } }
        }
      }
    ]);
    const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, Math.round(t.totalMinor)]));
    const receivedMinor = totalsMap.RECEIVED || 0;
    const spentMinor = totalsMap.SPENT || 0;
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
    logger.error({ err: error?.message || error }, 'Analytics route error');
    return res.status(500).json({ error: 'Failed to load analytics data' });
  }
}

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
    logger.error({ err: err?.message || err }, 'Audit chain health check failed');
    return res.status(500).json({ ok: false, error: 'Failed to verify audit chain integrity.' });
  }
}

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
    logger.error({ err: error?.message || error }, 'Customer data export failed');
    return res.status(500).json({ error: 'Failed to export organization data.' });
  }
}
