import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import { connectDB } from '../config/db.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress } from '../utils/security.js';
import { verifyAdminStepUp } from '../services/mfaService.js';
import { consumeRecoveryCode, issueAgentRecoveryCodes } from '../services/mfaRecoveryService.js';
import logger from '../utils/logger.js';
import {
  handleEnrollmentError,
  mintVaultCookies,
  normalizeEmail,
  validateEnrollmentInput
} from './adminAgentHelpers.js';

export {
  exportCustomerData,
  getAnalytics,
  getAuditChainHealth,
  getDonations,
  getLedger,
  getReserve,
  sendLedgerEmail
} from './adminReportsController.js';

/** @param {unknown} error */
const formatErr = (error) => (error instanceof Error ? error.message : error);

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function enrollAgent(req, res) {
  const input = validateEnrollmentInput(req.validatedBody || req.body);
  if (!input.ok) return res.status(400).json({ error: input.error });

  try {
    await connectDB();
    const otpRecord = await OtpVerification.findOne({
      email: input.cleanEmail,
      verified: true,
      expiresAt: { $gt: new Date() }
    });
    if (!otpRecord) return res.status(401).json({ error: 'Email not verified via OTP' });

    await new AuthorizedAgent({
      name: input.name,
      email: input.cleanEmail,
      password: input.password,
      kyc: input.kyc
    }).save();
    await OtpVerification.deleteMany({ email: input.cleanEmail });
    await recordAudit({
      req,
      action: 'ENROLL_AGENT',
      actorId: req.user?._id,
      actorEmail: req.user?.email,
      targetResource: input.cleanEmail,
      status: 'SUCCESS'
    });
    return res.status(201).json({ message: 'Agent enrolled successfully.' });
  } catch (error) {
    return handleEnrollmentError(res, error);
  }
}

/** @param {{ agentId?: unknown; email?: unknown }} input */
const resolveApproveTarget = ({ agentId, email }) => {
  const validAgentId =
    typeof agentId === 'string' && /^[0-9a-fA-F]{24}$/.test(agentId.trim()) ? agentId.trim() : '';
  if (validAgentId) return { ok: true, filter: { _id: { $eq: validAgentId } } };
  if (!email) return { ok: false, error: 'Provide either agentId or email to approve an agent.' };
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) return { ok: false, error: emailCheck.error };
  return { ok: true, filter: { email: { $eq: normalizeEmail(emailCheck.email) } } };
};

/** @param {HttpRequest} req @param {HttpResponse} res */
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
    logger.error({ err: formatErr(error) }, 'Approve agent error');
    return res.status(500).json({ error: 'Failed to approve agent account.' });
  }
}

/**
 * @param {{
 *   identity: { adminId?: unknown; email?: string | undefined };
 *   totpCode: string;
 *   recoveryCode: string;
 * }} input
 */
const verifyVaultFactor = async ({ identity, totpCode, recoveryCode }) => {
  if (recoveryCode) {
    const res = await consumeRecoveryCode({ ...identity, recoveryCode });
    return { ...res, failureMsg: 'Invalid or used recovery code.' };
  }
  const res = await verifyAdminStepUp({ ...identity, totpCode });
  return { ...res, failureMsg: 'Invalid or expired TOTP code.' };
};

/** @param {Record<string, unknown>} [body] */
const parseVaultFactors = (body = {}) => {
  const totpCode = typeof body.totpCode === 'string' ? body.totpCode.replace(/\s+/g, '') : '';
  const recoveryCode = typeof body.recoveryCode === 'string' ? body.recoveryCode.trim() : '';
  return { totpCode, recoveryCode, hasFactor: Boolean(totpCode || recoveryCode) };
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {{ ok: boolean; adminId?: unknown; method?: string; remainingCodes?: number }} verified
 */
const finalizeVaultUnlock = async (req, res, verified) => {
  const method = verified.method || 'totp';
  const agentRecord = await AuthorizedAgent.findById(verified.adminId)
    .select('tokenVersion')
    .lean();
  const minted = mintVaultCookies(res, verified.adminId, method, agentRecord?.tokenVersion ?? 0);
  if (!minted.ok) return res.status(minted.status ?? 500).json({ error: minted.error });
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

/** @param {HttpRequest} req */
const resolveVaultIdentity = (req) => ({
  adminId: req.user?._id || req.admin?.id,
  email: typeof req.body?.email === 'string' && req.body.email ? req.body.email : req.user?.email
});

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function verifyVault(req, res) {
  const { totpCode, recoveryCode, hasFactor } = parseVaultFactors(req.body);
  if (!hasFactor) {
    return res.status(400).json({ error: 'A valid 6-digit TOTP code or recovery code is required.' });
  }
  try {
    await connectDB();
    const verified = await verifyVaultFactor({ identity: resolveVaultIdentity(req), totpCode, recoveryCode });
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
    logger.error({ err: formatErr(error) }, 'Verify vault error');
    return res.status(500).json({ error: 'Failed to verify vault step-up.' });
  }
}

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function regenerateRecoveryCodes(req, res) {
  try {
    await connectDB();
    const result = await issueAgentRecoveryCodes({ adminId: req.user?._id, email: req.user?.email });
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
    logger.error({ err: formatErr(error) }, 'Recovery code rotation error');
    return res.status(500).json({ error: 'Failed to generate recovery codes.' });
  }
}

/** @param {HttpRequest} req @param {HttpResponse} res */
export function checkAccess(req, res) {
  res.status(200).json({ authorized: true, user: { id: req.user?._id, role: req.user?.role } });
}
