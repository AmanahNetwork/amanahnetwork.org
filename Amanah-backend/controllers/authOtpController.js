import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { clearCsrfToken } from '../middleware/csrf.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, hashOtp, safeCompare, validateEmailAddress } from '../utils/security.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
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

/**
 * @param {ReturnType<typeof getOrgConfig>} org
 * @param {string} otp
 */
const buildOtpEmailHtml = (org, otp) =>
  renderOfficialEmailHtml({
    title: 'Verification Code',
    preheader: `Your verification code is ${otp}. Valid for 5 minutes.`,
    contentHtml: `
      <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Verification Code</h2>
      <p>Use the secure code below to verify your email address for ${escapeHtml(org.name)}:</p>
      <div style="text-align: center; margin: 25px 0;">
        <div style="display: inline-block; background-color: #f8fafc; border: 2px dashed ${escapeHtml(org.primaryColor)}; padding: 14px 28px; border-radius: 8px; font-size: 28px; font-weight: 800; letter-spacing: 8px; color: ${escapeHtml(org.primaryColor)}; font-family: monospace;">${otp}</div>
      </div>
      <p style="font-size: 13px; color: #64748b;">This code expires in <strong>5 minutes</strong>. Never share it.</p>
    `,
    footerNote: `Security Verification &bull; ${escapeHtml(org.name)}`
  });

/**
 * @param {ReturnType<typeof getOrgConfig>} org
 * @param {string} cleanEmail
 * @param {string} otp
 */
const deliverOtpEmail = async (org, cleanEmail, otp) => {
  if (!process.env.RESEND_API_KEY) {
    if (process.env.NODE_ENV === 'production') {
      return { ok: false, status: 503, error: 'Email delivery service is not configured.' };
    }
    return { ok: true };
  }
  const mailRes = await sendMailHelper({
    to: cleanEmail,
    subject: `${org.name} Verification Code`,
    fromName: `${org.shortName} Verification`,
    replyTo: undefined,
    html: buildOtpEmailHtml(org, otp),
    text: `Your verification code is: ${otp}. It is valid for 5 minutes.`
  });
  if (!mailRes.success) {
    return {
      ok: false,
      status: 502,
      error: 'Failed to deliver OTP email. Please try again later.'
    };
  }
  return { ok: true };
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 */
export async function sendOtp(req, res) {
  const { email } = req.validatedBody || req.body || {};
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid || !emailCheck.email) {
    return res.status(400).json({ error: emailCheck.error });
  }

  const cleanEmail = emailCheck.email;
  const otp = crypto.randomInt(100000, 1000000).toString();

  try {
    await connectDB();
    const existing = await OtpVerification.findOne({ email: cleanEmail });
    const now = Date.now();
    const waitSeconds = getOtpCooldownSeconds(existing, now);
    if (waitSeconds > 0) {
      return res.status(429).json({
        error: `Please wait ${waitSeconds} seconds before requesting a new OTP.`,
        retryAfter: waitSeconds
      });
    }
    await OtpVerification.findOneAndUpdate(
      { email: cleanEmail },
      {
        $set: {
          otpHash: hashOtp(cleanEmail, otp),
          verified: false,
          attempts: 0,
          lastSentAt: new Date(),
          expiresAt: new Date(now + 5 * 60 * 1000)
        }
      },
      { upsert: true, returnDocument: 'after' }
    );
  } catch (err) {
    logger.error({ err: formatErr(err) }, 'OTP persistence error');
    return res.status(500).json({ error: 'Unable to generate OTP at this time.' });
  }

  const delivery = await deliverOtpEmail(getOrgConfig(), cleanEmail, otp);
  if (!delivery.ok) return res.status(delivery.status ?? 502).json({ error: delivery.error });

  return res.json({
    message: 'OTP Sent',
    ...(process.env.NODE_ENV === 'development' ? { debugOtp: otp } : {})
  });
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
const sendOtpCheckResult = async (res, record, check) => {
  if (!check.ok) {
    if (record && check.incrementAttempts) {
      record.attempts += 1;
      await record.save();
    }
    return res.status(check.status ?? 400).json({ error: check.error });
  }
  if (record) {
    record.verified = true;
    await record.save();
  }
  const email = /** @type {{ email?: string }} */ (record || {}).email || '';
  const donorToken = email ? await issueDonorVerificationToken(email) : null;
  return res.json({
    verified: true,
    ...(donorToken
      ? {
          donationVerificationToken: donorToken.token,
          donationTokenExpiresIn: donorToken.expiresInSeconds
        }
      : {})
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
