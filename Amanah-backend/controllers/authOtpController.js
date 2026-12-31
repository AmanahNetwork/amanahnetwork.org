import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { clearCsrfToken } from '../middleware/csrf.js';
import { recordAudit } from '../utils/auditLogger.js';
import { hashOtp, safeCompare, validateEmailAddress } from '../utils/security.js';
import { deliverOtpEmail } from '../services/otpEmailHelper.js';
import {
  issuePasswordResetToken,
  verifyAndApplyPasswordReset
} from '../services/authPasswordService.js';
import { issueDonorVerificationToken } from '../services/donorVerificationService.js';
import logger from '../utils/logger.js';

const OTP_COOLDOWN_MS = 30 * 1000;

/** @param {unknown} err */
const formatErr = (err) => (err instanceof Error ? err.message : err);

/**
 * @param {{ lastSentAt?: Date | null } | null | undefined} existing
 * @param {number} now
 */
const getOtpCooldownSeconds = (existing, now) => {
  if (!existing?.lastSentAt) return 0;
  const elapsed = now - existing.lastSentAt.getTime();
  return elapsed < OTP_COOLDOWN_MS ? Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000) : 0;
};

/** @param {HttpRequest} req @param {HttpResponse} res */
export async function sendOtp(req, res) {
  const emailCheck = validateEmailAddress((req.validatedBody || req.body || {}).email);
  if (!emailCheck.valid || !emailCheck.email) return res.status(400).json({ error: emailCheck.error });
  const cleanEmail = emailCheck.email;
  const otp = crypto.randomInt(100000, 1000000).toString();
  try {
    await connectDB();
    const now = Date.now();
    const waitSeconds = getOtpCooldownSeconds(await OtpVerification.findOne({ email: cleanEmail }), now);
    if (waitSeconds > 0) {
      return res.status(429).json({
        error: `Please wait ${waitSeconds} seconds before requesting a new OTP.`,
        retryAfter: waitSeconds
      });
    }
    await OtpVerification.findOneAndUpdate(
      { email: cleanEmail },
      { $set: { otpHash: hashOtp(cleanEmail, otp), verified: false, attempts: 0, lastSentAt: new Date(), expiresAt: new Date(now + 5 * 60 * 1000) } },
      { upsert: true, returnDocument: 'after' }
    );
  } catch (err) {
    logger.error({ err: formatErr(err) }, 'OTP persistence error');
    return res.status(500).json({ error: 'Unable to generate OTP at this time.' });
  }
  const delivery = await deliverOtpEmail(getOrgConfig(), cleanEmail, otp);
  if (!delivery.ok) return res.status(delivery.status ?? 502).json({ error: delivery.error });
  return res.json({ message: 'OTP Sent', ...(process.env.NODE_ENV === 'development' ? { debugOtp: otp } : {}) });
}

/**
 * @param {{ expiresAt: Date, attempts: number, otpHash: string } | null} record
 * @param {string} email
 * @param {unknown} otp
 */
const checkOtpRecord = (record, email, otp) => {
  if (!record || record.expiresAt <= new Date()) {
    return {
      ok: false,
      status: 400,
      error: 'OTP expired or not found. Please request a new OTP.',
      incrementAttempts: false
    };
  }
  if (record.attempts >= 5) {
    return {
      ok: false,
      status: 429,
      error: 'Too many invalid OTP attempts. Please request a new OTP.',
      incrementAttempts: false
    };
  }
  if (!safeCompare(hashOtp(email, String(otp).trim()), record.otpHash)) {
    return { ok: false, status: 400, error: 'Invalid OTP', incrementAttempts: true };
  }
  return { ok: true };
};

/** @param {Record<string, unknown> | undefined} body */
const parseVerifyOtpInput = (body) => {
  const email = body?.email;
  const otp = body?.otp;
  if (!email || !otp) return { ok: false, error: 'Email and OTP are required' };
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid || !emailCheck.email) return { ok: false, error: emailCheck.error };
  return { ok: true, email: emailCheck.email, otp };
};

/**
 * @param {HttpResponse} res
 * @param {{ verified: boolean, attempts: number, save: () => Promise<unknown> } | null} record
 * @param {{ ok: boolean, status?: number, error?: string, incrementAttempts?: boolean }} check
 */
/** @param {{ _id?: unknown }} record */
const claimOtpRecord = (record) =>
  OtpVerification.findOneAndUpdate(
    { _id: record._id, verified: false, expiresAt: { $gt: new Date() } },
    { $set: { verified: true } },
    { returnDocument: 'after' }
  );

/** @param {{ _id?: unknown } | null} record @param {{ incrementAttempts?: boolean }} check */
const maybeIncrementOtpAttempts = async (record, check) => {
  if (!record || !check.incrementAttempts) return;
  await OtpVerification.findOneAndUpdate(
    { _id: record._id, attempts: { $lt: 5 } },
    { $inc: { attempts: 1 } }
  );
};

/**
 * @param {HttpResponse} res
 * @param {{ _id?: unknown, verified: boolean, attempts: number, save: () => Promise<unknown> } | null} record
 * @param {{ ok: boolean, status?: number, error?: string, incrementAttempts?: boolean }} check
 */
const sendOtpCheckResult = async (res, record, check) => {
  if (!check.ok) {
    await maybeIncrementOtpAttempts(record, check);
    return res.status(check.status ?? 400).json({ error: check.error });
  }
  if (record && !(await claimOtpRecord(record))) {
    return res.status(400).json({ error: 'OTP already used or expired. Please request a new OTP.' });
  }
  const email = /** @type {{ email?: string }} */ (record || {}).email || '';
  const donorToken = email ? await issueDonorVerificationToken(email) : null;
  return res.json({
    verified: true,
    ...(donorToken ? { donationVerificationToken: donorToken.token, donationTokenExpiresIn: donorToken.expiresInSeconds } : {})
  });
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 */
export async function verifyOtp(req, res) {
  const input = parseVerifyOtpInput(req.validatedBody || req.body);
  if (!input.ok || !input.email) return res.status(400).json({ error: input.error });

  try {
    await connectDB();
    const record = await OtpVerification.findOne({ email: input.email });
    const check = checkOtpRecord(record, input.email, input.otp);
    return sendOtpCheckResult(res, record, check);
  } catch (err) {
    logger.error({ err: formatErr(err) }, 'OTP verify error');
    return res.status(500).json({ error: 'Failed to verify OTP. Please try again.' });
  }
}

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 */
export async function forgotPassword(req, res) {
  const genericResponse = {
    message: 'If an account with that email exists, a password reset token has been sent.'
  };
  try {
    await connectDB();
    const emailCheck = validateEmailAddress(req.body?.email);
    if (!emailCheck.valid || !emailCheck.email) return res.status(200).json(genericResponse);
    const agent = await AuthorizedAgent.findOne({ email: emailCheck.email });
    if (!agent) {
      await recordAudit({
        req,
        action: 'PASSWORD_RESET_REQUEST',
        actorEmail: emailCheck.email,
        status: 'BLOCKED',
        details: { reason: 'Account not found' }
      });
      return res.status(200).json(genericResponse);
    }
    await issuePasswordResetToken(agent, emailCheck.email);
    await recordAudit({
      req,
      action: 'PASSWORD_RESET_REQUEST',
      actorId: agent._id,
      actorEmail: emailCheck.email,
      actorRole: 'AGENT',
      status: 'SUCCESS'
    });
    return res.status(200).json(genericResponse);
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Forgot password error'
    );
    return res.status(200).json(genericResponse);
  }
}

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 */
export async function resetPassword(req, res) {
  try {
    const body = req.validatedBody || req.body || {};
    const token = typeof body.token === 'string' ? body.token : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const totpCode = typeof body.totpCode === 'string' ? body.totpCode : undefined;
    await connectDB();
    const result = await verifyAndApplyPasswordReset({ token, newPassword, totpCode });
    if (!result.ok) return res.status(result.status ?? 400).json({ error: result.error });

    const { maxAge: _maxAge, ...clearOptions } = getSecureCookieOptions(0);
    res.clearCookie('token', clearOptions);
    res.clearCookie('stepUpToken', clearOptions);
    clearCsrfToken(res);
    await recordAudit({
      req,
      action: 'PASSWORD_RESET_COMPLETE',
      actorId: result.account._id,
      actorEmail: result.cleanEmail,
      actorRole: 'AGENT',
      status: 'SUCCESS'
    });
    return res.status(200).json({ message: 'Password updated successfully. Please log in again.' });
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Reset password error'
    );
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
}
