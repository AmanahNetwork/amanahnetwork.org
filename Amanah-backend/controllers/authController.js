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
import {
  escapeHtml,
  hashOtp,
  safeCompare,
  validateEmailAddress
} from '../utils/security.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import { verifyAdminStepUp } from '../services/mfaService.js';
import logger from '../utils/logger.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;
const OTP_COOLDOWN_MS = 30 * 1000;

async function handleFailedLogin(account) {
  account.failedLoginAttempts = (account.failedLoginAttempts || 0) + 1;
  if (account.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
    account.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
  }
  await account.save();
}

async function clearLoginLock(account) {
  if (account.failedLoginAttempts || account.lockUntil) {
    account.failedLoginAttempts = 0;
    account.lockUntil = null;
    await account.save();
  }
}

function getRemainingLockMinutes(lockUntil) {
  const remainingMs = new Date(lockUntil).getTime() - Date.now();
  return remainingMs > 0 ? Math.ceil(remainingMs / 60000) : 0;
}

function hashResetToken(rawToken) {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error('Server Configuration Error: JWT_SECRET missing');
  }
  return crypto.createHmac('sha256', secret).update(String(rawToken)).digest('hex');
}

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
    if (!jwtSecret) {
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });
    }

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
        return res.status(429).json({
          error: `Account temporarily locked. Try again in ${mins} minute(s).`
        });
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

      if (agent.password) {
        const isMatch = await bcrypt.compare(password, agent.password);
        if (isMatch) {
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
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }
  const cleanEmail = emailCheck.email;
  const otp = crypto.randomInt(100000, 1000000).toString();

  try {
    await connectDB();
    const existingOtp = await OtpVerification.findOne({ email: cleanEmail });
    if (existingOtp?.lastSentAt) {
      const elapsedMs = Date.now() - new Date(existingOtp.lastSentAt).getTime();
      if (elapsedMs < OTP_COOLDOWN_MS) {
        const retryAfter = Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000);
        return res.status(429).json({
          error: `Please wait ${retryAfter} seconds before resending OTP.`,
          retryAfter
        });
      }
    }
    await OtpVerification.findOneAndUpdate(
      { email: cleanEmail },
      {
        otpHash: hashOtp(cleanEmail, otp),
        verified: false,
        attempts: 0,
        lastSentAt: new Date(),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000)
      },
      { upsert: true, returnDocument: 'after' }
    );
  } catch (err) {
    logger.error({ err: err?.message || err }, 'OTP store error');
    return res.status(500).json({ error: 'Failed to generate OTP. Please try again.' });
  }

  const org = getOrgConfig();
  const safeOrgName = escapeHtml(org.name);
  const otpHtml = renderOfficialEmailHtml({
    title: `Verification OTP Code - ${org.name}`,
    preheader: `Your verification code is ${otp}. Valid for 10 minutes.`,
    contentHtml: `
      <div style="text-align: center; padding: 10px 0;">
        <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Email Verification Code</h2>
        <p style="font-size: 14px; color: #475569; margin: 0 0 24px;">Please use the following 6-digit One-Time Password (OTP) to complete your verification:</p>
        <div style="display: inline-block; background-color: #f8fafc; border: 2px dashed ${escapeHtml(org.accentColor)}; border-radius: 8px; padding: 16px 32px; margin: 0 auto 20px;">
          <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: ${escapeHtml(org.primaryColor)}; font-family: monospace;">${otp}</span>
        </div>
        <p style="font-size: 12px; color: #94a3b8; margin: 15px 0 0;">
          This code will expire in <strong>10 minutes</strong>. If you did not initiate this request, you can safely ignore this email.
        </p>
      </div>
    `,
    footerNote: `Never share this code with anyone. ${safeOrgName} will never ask for your OTP.`
  });

  const mailResult = await sendMailHelper({
    to: cleanEmail,
    subject: `Your ${org.shortName} Verification OTP Code`,
    text: `Your verification OTP code for ${org.name} is: ${otp}`,
    html: otpHtml
  });

  if (mailResult.success) {
    return res.json({ message: 'OTP Sent successfully to your email.' });
  }

  logger.warn('OTP direct delivery returned warning; internal OTP generated');
  return res.json({
    message: 'OTP Sent',
    ...(process.env.NODE_ENV === 'development' ? { debugOtp: otp } : {})
  });
}

export async function verifyOtp(req, res) {
  const { email, otp } = req.body || {};
  if (!email || !otp) return res.status(400).json({ error: 'Email and OTP are required' });

  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }
  const cleanEmail = emailCheck.email;
  const cleanOtp = String(otp).trim();

  try {
    await connectDB();
    const record = await OtpVerification.findOne({ email: cleanEmail });
    if (!record || record.expiresAt <= new Date()) {
      return res.status(400).json({ error: 'OTP expired or not found. Please request a new OTP.' });
    }
    if (record.attempts >= 5) {
      return res.status(429).json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' });
    }
    if (safeCompare(hashOtp(cleanEmail, cleanOtp), record.otpHash)) {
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
    const { email } = req.body || {};
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) {
      return res.status(200).json(genericResponse);
    }

    const cleanEmail = emailCheck.email;
    const agent = await AuthorizedAgent.findOne({ email: cleanEmail });

    if (!agent) {
      await recordAudit({
        req,
        action: 'PASSWORD_RESET_REQUEST',
        actorEmail: cleanEmail,
        status: 'BLOCKED',
        details: { reason: 'Account not found' }
      });
      return res.status(200).json(genericResponse);
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);

    await OtpVerification.findOneAndUpdate(
      { email: `reset:agent:${cleanEmail}` },
      {
        $set: {
          otpHash: tokenHash,
          verified: false,
          attempts: 0,
          lastSentAt: new Date(),
          expiresAt
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    const safeName = escapeHtml(agent.name || 'Agent');

    const org = getOrgConfig();
    const html = renderOfficialEmailHtml({
      title: `Password Reset Request - ${org.name}`,
      preheader: `Your ${org.name} password reset token expires in 15 minutes.`,
      contentHtml: `
        <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Password Reset Request</h2>
        <p>Hello ${safeName},</p>
        <p>We received a request to reset the password for <strong>${escapeHtml(cleanEmail)}</strong>.</p>
        <p style="font-size: 13px; color: #475569;">Reset Token (expires in 15 minutes): <code style="word-break: break-all;">${escapeHtml(rawToken)}</code></p>
        <p style="font-size: 12px; color: #64748b;">If you did not request this, ignore this email. Your current password remains unchanged.</p>
      `,
      footerNote: `${escapeHtml(org.name)} Security`
    });

    await sendMailHelper({
      to: cleanEmail,
      subject: `${org.name} Password Reset Token`,
      text: `Your password reset token (expires in 15 minutes): ${rawToken}`,
      html
    });

    await recordAudit({
      req,
      action: 'PASSWORD_RESET_REQUEST',
      actorId: agent._id,
      actorEmail: cleanEmail,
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
    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res
        .status(400)
        .json({ error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }

    await connectDB();

    // Direct indexed lookup on { otpHash, expiresAt } instead of loading all reset records into memory
    const expectedHash = hashResetToken(token.trim().toLowerCase());
    const matchedRecord = await OtpVerification.findOne({
      otpHash: expectedHash,
      email: /^reset:agent:/i,
      expiresAt: { $gt: new Date() }
    });

    if (!matchedRecord || !safeCompare(matchedRecord.otpHash, expectedHash)) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }

    const cleanEmail = matchedRecord.email.replace(/^reset:agent:/i, '');
    const account = await AuthorizedAgent.findOne({ email: cleanEmail }).select('+totpSecretEncrypted');

    if (!account) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }

    if (account.totpEnabled) {
      const cleanTotp = String(totpCode || '').replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanTotp)) {
        return res.status(403).json({ error: '6-digit authenticator code is required.' });
      }
      const mfaCheck = await verifyAdminStepUp({ adminId: account._id, totpCode: cleanTotp });
      if (!mfaCheck?.ok) {
        return res.status(403).json({ error: 'Invalid or expired authenticator code.' });
      }
    }

    account.password = newPassword;
    account.tokenVersion = (account.tokenVersion ?? 0) + 1;
    account.failedLoginAttempts = 0;
    account.lockUntil = null;
    await account.save();

    await OtpVerification.deleteOne({ _id: matchedRecord._id });

    const { maxAge: _maxAge, ...clearOptions } = getSecureCookieOptions(0);
    res.clearCookie('token', clearOptions);
    res.clearCookie('stepUpToken', clearOptions);
    clearCsrfToken(res);

    await recordAudit({
      req,
      action: 'PASSWORD_RESET_COMPLETE',
      actorId: account._id,
      actorEmail: cleanEmail,
      actorRole: 'AGENT',
      status: 'SUCCESS'
    });

    return res.status(200).json({ message: 'Password updated successfully. Please log in again.' });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Reset password error');
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
}
