import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { clearCsrfToken, issueCsrfToken } from '../middleware/csrf.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, hashOtp, safeCompare, validateEmailAddress } from '../utils/security.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import {
  clearLoginLock,
  getRemainingLockMinutes,
  handleFailedLogin,
  issuePasswordResetToken,
  MIN_PASSWORD_LENGTH,
  verifyAndApplyPasswordReset
} from '../services/authPasswordService.js';
import logger from '../utils/logger.js';

const OTP_COOLDOWN_MS = 30 * 1000;

export async function login(req, res) {
  try {
    await connectDB();
    const { email, password } = req.body || {};
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required strings.' });
    }

    const emailCheck = validateEmailAddress(email);
    const cleanEmail = emailCheck.valid ? emailCheck.email : email.toLowerCase().trim();
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret)
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });

    const agent = await AuthorizedAgent.findOne({ email: cleanEmail }).select('+password');
    if (agent) {
      if (agent.lockUntil && new Date(agent.lockUntil).getTime() > Date.now()) {
        const mins = getRemainingLockMinutes(agent.lockUntil);
        await recordAudit({
          req,
          action: 'LOGIN_LOCKED',
          actorId: agent._id,
          actorEmail: agent.email,
          actorRole: 'AGENT',
          status: 'BLOCKED',
          details: { remainingMinutes: mins }
        });
        return res
          .status(429)
          .json({ error: `Account temporarily locked. Try again in ${mins} minute(s).` });
      }
      if (!agent.isVerified) {
        await recordAudit({
          req,
          action: 'LOGIN_FAILED',
          actorId: agent._id,
          actorEmail: agent.email,
          actorRole: 'AGENT',
          status: 'BLOCKED',
          details: { reason: 'Unverified agent account' }
        });
        return res.status(403).json({ error: 'Agent account is pending verification.' });
      }
      if (agent.password && (await bcrypt.compare(password, agent.password))) {
        await clearLoginLock(agent);
        const token = jwt.sign(
          { id: agent._id, role: 'AGENT', tv: agent.tokenVersion ?? 0 },
          jwtSecret,
          { expiresIn: '1h' }
        );
        res.cookie('token', token, getSecureCookieOptions(3600000));
        const csrfToken = issueCsrfToken(req, res, { rotate: true });
        await recordAudit({
          req,
          action: 'AGENT_LOGIN',
          actorId: agent._id,
          actorEmail: agent.email,
          actorRole: 'AGENT',
          status: 'SUCCESS'
        });
        return res.status(200).json({
          message: 'Login Successful',
          csrfToken,
          user: { id: agent._id, name: agent.name, email: agent.email, role: 'AGENT' }
        });
      }
      await handleFailedLogin(agent);
      await recordAudit({
        req,
        action: 'LOGIN_FAILED',
        actorId: agent._id,
        actorEmail: cleanEmail,
        actorRole: 'AGENT',
        status: 'FAILED',
        details: {
          reason: 'Invalid password credentials',
          failedLoginAttempts: agent.failedLoginAttempts
        }
      });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    await recordAudit({
      req,
      action: 'LOGIN_FAILED',
      actorEmail: cleanEmail,
      actorRole: 'AGENT',
      status: 'FAILED',
      details: { reason: 'Invalid credentials or unverified account' }
    });
    return res.status(401).json({ error: 'Invalid credentials' });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Login endpoint error');
    return res.status(500).json({ error: 'Internal Server Error during authentication.' });
  }
}

export async function logout(req, res) {
  const { maxAge: _maxAge, ...clearOptions } = getSecureCookieOptions(0);
  const rawToken = req.cookies?.token;

  if (rawToken && process.env.JWT_SECRET) {
    try {
      await connectDB();
      const decoded = jwt.verify(rawToken, process.env.JWT_SECRET);
      if (decoded?.id) {
        if (/^[0-9a-fA-F]{24}$/.test(String(decoded.id))) {
          await AuthorizedAgent.findByIdAndUpdate(decoded.id, { $inc: { tokenVersion: 1 } });
        }
        await recordAudit({
          req,
          action: 'LOGOUT',
          actorId: decoded.id,
          actorRole: decoded.role,
          status: 'SUCCESS'
        });
      }
    } catch {
      // Ignore expired/invalid token during logout; still clear cookies
    }
  } else {
    await recordAudit({ req, action: 'LOGOUT', status: 'SUCCESS' });
  }

  res.clearCookie('token', clearOptions);
  res.clearCookie('stepUpToken', clearOptions);
  clearCsrfToken(res);
  return res.status(200).json({ message: 'Logged out successfully' });
}

export async function sendOtp(req, res) {
  const { email } = req.body || {};
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

  const cleanEmail = emailCheck.email;
  const otp = crypto.randomInt(100000, 1000000).toString();

  try {
    await connectDB();
    const existing = await OtpVerification.findOne({ email: cleanEmail });
    const now = Date.now();
    if (existing?.lastSentAt && now - existing.lastSentAt.getTime() < OTP_COOLDOWN_MS) {
      const waitSeconds = Math.ceil(
        (OTP_COOLDOWN_MS - (now - existing.lastSentAt.getTime())) / 1000
      );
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
    logger.error({ err: err?.message || err }, 'OTP persistence error');
    return res.status(500).json({ error: 'Unable to generate OTP at this time.' });
  }

  const org = getOrgConfig();
  const otpHtml = renderOfficialEmailHtml({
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

  if (process.env.RESEND_API_KEY) {
    const mailRes = await sendMailHelper({
      to: cleanEmail,
      subject: `${org.name} Verification Code`,
      fromName: `${org.shortName} Verification`,
      html: otpHtml,
      text: `Your verification code is: ${otp}. It is valid for 5 minutes.`
    });
    if (!mailRes.success)
      return res
        .status(502)
        .json({ error: 'Failed to deliver OTP email. Please try again later.' });
  } else if (process.env.NODE_ENV === 'production') {
    return res.status(503).json({ error: 'Email delivery service is not configured.' });
  }

  return res.json({
    message: 'OTP Sent',
    ...(process.env.NODE_ENV === 'development' ? { debugOtp: otp } : {})
  });
}

export async function verifyOtp(req, res) {
  const { email, otp } = req.body || {};
  if (!email || !otp) return res.status(400).json({ error: 'Email and OTP are required' });
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

  try {
    await connectDB();
    const record = await OtpVerification.findOne({ email: emailCheck.email });
    if (!record || record.expiresAt <= new Date()) {
      return res.status(400).json({ error: 'OTP expired or not found. Please request a new OTP.' });
    }
    if (record.attempts >= 5) {
      return res
        .status(429)
        .json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' });
    }
    if (safeCompare(hashOtp(emailCheck.email, String(otp).trim()), record.otpHash)) {
      record.verified = true;
      await record.save();
      return res.json({ verified: true });
    }
    record.attempts += 1;
    await record.save();
    return res.status(400).json({ error: 'Invalid OTP' });
  } catch (err) {
    logger.error({ err: err?.message || err }, 'OTP verify error');
    return res.status(500).json({ error: 'Failed to verify OTP. Please try again.' });
  }
}

export async function forgotPassword(req, res) {
  const genericResponse = {
    message: 'If an account with that email exists, a password reset token has been sent.'
  };
  try {
    await connectDB();
    const emailCheck = validateEmailAddress(req.body?.email);
    if (!emailCheck.valid) return res.status(200).json(genericResponse);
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
    logger.error({ err: error?.message || error }, 'Forgot password error');
    return res.status(200).json(genericResponse);
  }
}

export async function resetPassword(req, res) {
  try {
    const { token, newPassword, totpCode } = req.body || {};
    if (!token || typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token.trim())) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }
    if (
      !newPassword ||
      typeof newPassword !== 'string' ||
      newPassword.length < MIN_PASSWORD_LENGTH
    ) {
      return res
        .status(400)
        .json({ error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    await connectDB();
    const result = await verifyAndApplyPasswordReset({ token, newPassword, totpCode });
    if (!result.ok) return res.status(result.status).json({ error: result.error });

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
    logger.error({ err: error?.message || error }, 'Reset password error');
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
}
