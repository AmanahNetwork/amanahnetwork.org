import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import axios from 'axios';
import User from '../models/User.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions } from '../config/env.js';
import { recordAudit } from '../utils/auditLogger.js';
import {
  escapeHtml,
  hashOtp,
  safeCompare,
  validateEmailAddress,
  validatePhoneNumber
} from '../utils/security.js';
import { botProtection, userAuth } from '../middleware/security.js';
import { authLimiter, otpLimiter } from '../middleware/rateLimiters.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';

const router = express.Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;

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

function getSafeClientUrl() {
  const raw = (process.env.CLIENT_URL || '').trim().replace(/\/$/, '');
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return raw;
  } catch {
    return null;
  }
}

function hashResetToken(rawToken) {
  const secret = process.env.JWT_SECRET || '';
  return crypto.createHmac('sha256', secret).update(String(rawToken)).digest('hex');
}

function buildResetUrl(rawToken) {
  const baseUrl = getSafeClientUrl();
  if (!baseUrl) return null;
  const url = new URL('/admin-login', baseUrl);
  url.searchParams.set('resetToken', rawToken);
  return url.toString();
}

router.post('/api/auth/login', authLimiter, botProtection, async (req, res) => {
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

    const user = await User.findOne({ email: cleanEmail }).select('+password');
    if (user && user.isVerified) {
      if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
        const mins = getRemainingLockMinutes(user.lockUntil);
        await recordAudit({
          req,
          action: 'LOGIN_LOCKED',
          actorId: user._id,
          actorEmail: user.email,
          actorRole: user.role || 'USER',
          status: 'BLOCKED',
          details: { remainingMinutes: mins }
        });
        return res.status(429).json({
          error: `Account temporarily locked. Try again in ${mins} minute(s).`
        });
      }

      if (!user.password) {
        return res.status(401).json({
          error: 'Password login not enabled for this account. Please verify via OTP.'
        });
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (isMatch) {
        await clearLoginLock(user);

        const token = jwt.sign(
          { id: user._id, role: user.role || 'USER', tv: user.tokenVersion ?? 0 },
          jwtSecret,
          { expiresIn: '1h' }
        );
        res.cookie('token', token, getSecureCookieOptions(3600000));

        await recordAudit({
          req,
          action: 'USER_LOGIN',
          actorId: user._id,
          actorEmail: user.email,
          actorRole: user.role || 'USER',
          status: 'SUCCESS'
        });

        return res.status(200).json({
          message: 'Login Successful',
          user: {
            id: user._id,
            name: `${user.firstName} ${user.lastName}`,
            email: user.email,
            role: user.role
          }
        });
      }

      await handleFailedLogin(user);
      await recordAudit({
        req,
        action: 'LOGIN_FAILED',
        actorId: user._id,
        actorEmail: cleanEmail,
        actorRole: user.role || 'USER',
        status: 'FAILED',
        details: {
          reason: 'Invalid password credentials',
          failedLoginAttempts: user.failedLoginAttempts
        }
      });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    await recordAudit({
      req,
      action: 'LOGIN_FAILED',
      actorEmail: cleanEmail,
      actorRole: 'USER',
      status: 'FAILED',
      details: { reason: 'Invalid credentials or unverified account' }
    });
    return res.status(401).json({ error: 'Invalid credentials' });
  } catch (error) {
    console.error('Login Endpoint Error:', error);
    return res.status(500).json({ error: 'Internal Server Error during authentication.' });
  }
});

router.post('/api/auth/logout', async (req, res) => {
  const { maxAge, ...clearOptions } = getSecureCookieOptions(0);
  const rawToken = req.cookies?.token;

  if (rawToken && process.env.JWT_SECRET) {
    try {
      await connectDB();
      const decoded = jwt.verify(rawToken, process.env.JWT_SECRET);
      if (decoded?.id) {
        if (decoded.role === 'AGENT') {
          await AuthorizedAgent.findByIdAndUpdate(decoded.id, { $inc: { tokenVersion: 1 } });
        } else {
          await User.findByIdAndUpdate(decoded.id, { $inc: { tokenVersion: 1 } });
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
  return res.status(200).json({ message: 'Logged out successfully' });
});

router.post('/api/user/delete-data', userAuth, async (req, res) => {
  try {
    await connectDB();
    const userId = req.user?._id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: 'Unauthorized: Valid user session required for data deletion.' });
    }

    const anonymizedEmail = `deleted_${Date.now()}_${crypto.randomBytes(4).toString('hex')}@anonymized.amanah`;
    const updated = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          firstName: 'Anonymized',
          lastName: 'User',
          email: anonymizedEmail,
          mobileNumber: '',
          isVerified: false,
          failedLoginAttempts: 0,
          lockUntil: null
        },
        $inc: { tokenVersion: 1 },
        $unset: {
          password: '',
          verificationToken: ''
        }
      },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    await recordAudit({
      req,
      action: 'GDPR_DATA_DELETION',
      actorId: userId,
      status: 'SUCCESS'
    });

    const { maxAge, ...clearOptions } = getSecureCookieOptions(0);
    res.clearCookie('token', clearOptions);
    res.clearCookie('stepUpToken', clearOptions);
    return res.status(200).json({
      message:
        'Personal identifying information has been successfully removed in compliance with privacy policies.'
    });
  } catch (error) {
    console.error('Data Deletion Error:', error);
    return res.status(500).json({ error: 'Failed to process data deletion request.' });
  }
});

router.post('/api/register', authLimiter, botProtection, async (req, res) => {
  try {
    await connectDB();
    const { firstName, lastName, email, mobileNumber, role } = req.body || {};

    if (!email || !firstName || !lastName || typeof email !== 'string') {
      return res.status(400).json({ error: 'First Name, Last Name, and Email are required strings.' });
    }

    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) {
      return res.status(400).json({ error: emailCheck.error });
    }

    if (mobileNumber && String(mobileNumber).trim()) {
      const phoneCheck = validatePhoneNumber(mobileNumber);
      if (!phoneCheck.valid) {
        return res.status(400).json({ error: phoneCheck.error });
      }
    }

    const cleanEmail = emailCheck.email;

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }

    const otpRecord = await OtpVerification.findOneAndDelete({
      email: cleanEmail,
      verified: true,
      expiresAt: { $gt: new Date() }
    });
    if (!otpRecord) {
      return res.status(400).json({ error: 'Email address has not been verified via OTP.' });
    }

    const allowedRole = ['DONOR', 'BENEFICIARY'].includes(role) ? role : 'DONOR';
    const token = crypto.randomBytes(32).toString('hex');
    const newUser = new User({
      firstName: String(firstName).trim(),
      lastName: String(lastName).trim(),
      email: cleanEmail,
      mobileNumber: mobileNumber ? String(mobileNumber).trim() : '',
      role: allowedRole,
      verificationToken: token,
      isVerified: true
    });
    await newUser.save();

    try {
      const safeFirstName = escapeHtml(String(firstName).trim());
      const welcomeHtml = renderOfficialEmailHtml({
        title: 'Welcome to Amanah Network',
        preheader: `Welcome to Amanah Network, ${safeFirstName}! Your account has been created.`,
        contentHtml: `
          <h2 style="color: #284D3D; margin-top: 0; font-size: 20px;">Welcome to Amanah Network, ${safeFirstName}!</h2>
          <p>We are thrilled to welcome you to the <strong>Amanah Network</strong>. Your account has been created and verified successfully.</p>
          <div style="background-color: #f8fafc; padding: 18px 20px; border-left: 4px solid #C5A059; border-radius: 6px; margin: 22px 0;">
            <p style="margin: 0 0 6px; font-size: 14px;"><strong>Account Email:</strong> ${escapeHtml(cleanEmail)}</p>
            <p style="margin: 0; font-size: 14px;"><strong>Account Role:</strong> ${escapeHtml(allowedRole)}</p>
          </div>
          <p>Thank you for partnering with us in building complete trust, accountability, and impact in community aid.</p>
        `,
        footerNote: 'This is an automated confirmation of your Amanah Network account registration.'
      });

      await sendMailHelper({
        to: cleanEmail,
        subject: 'Welcome to Amanah Network',
        html: welcomeHtml,
        text: `Hello ${firstName},\n\nWe are thrilled to welcome you to the Amanah Network! Your account has been created successfully.\nThank you for joining us in making a difference!`
      });
    } catch (emailErr) {
      console.error('Email notification warning:', emailErr.message);
    }

    return res.status(201).json({ message: 'Registration successful! Account created.' });
  } catch (error) {
    console.error('Registration error:', error);
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }
    return res.status(400).json({ error: 'Registration failed' });
  }
});

router.get('/api/verify/:token', async (req, res) => {
  try {
    await connectDB();
    const token = String(req.params.token || '').trim();
    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).send('Invalid or expired token.');
    }
    const user = await User.findOneAndUpdate(
      { verificationToken: token },
      { $set: { isVerified: true }, $unset: { verificationToken: '' } }
    );
    if (!user) return res.status(400).send('Invalid or expired token.');
    return res.send('<h1>Account Verified!</h1>');
  } catch (error) {
    console.error('Token Verification Error:', error);
    return res.status(500).send('Verification service unavailable.');
  }
});

router.post('/api/auth/send-otp', otpLimiter, botProtection, async (req, res) => {
  const { email } = req.body || {};
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }
  const cleanEmail = emailCheck.email;
  const OTP_COOLDOWN_MS = 30 * 1000;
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
      { upsert: true, new: true }
    );
  } catch (err) {
    console.error('OTP Store Error:', err);
    return res.status(500).json({ error: 'Failed to generate OTP. Please try again.' });
  }

  const otpHtml = renderOfficialEmailHtml({
    title: 'Verification OTP Code - Amanah Network',
    preheader: `Your verification code is ${otp}. Valid for 10 minutes.`,
    contentHtml: `
      <div style="text-align: center; padding: 10px 0;">
        <h2 style="color: #284D3D; margin-top: 0; font-size: 20px;">Email Verification Code</h2>
        <p style="font-size: 14px; color: #475569; margin: 0 0 24px;">Please use the following 6-digit One-Time Password (OTP) to complete your verification:</p>
        <div style="display: inline-block; background-color: #f8fafc; border: 2px dashed #C5A059; border-radius: 8px; padding: 16px 32px; margin: 0 auto 20px;">
          <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #284D3D; font-family: monospace;">${otp}</span>
        </div>
        <p style="font-size: 12px; color: #94a3b8; margin: 15px 0 0;">
          This code will expire in <strong>10 minutes</strong>. If you did not initiate this request, you can safely ignore this email.
        </p>
      </div>
    `,
    footerNote: 'Never share this code with anyone. Amanah Network will never ask for your OTP.'
  });

  const mailResult = await sendMailHelper({
    to: cleanEmail,
    subject: 'Your Amanah Verification OTP Code',
    text: `Your verification OTP code for Amanah Network is: ${otp}`,
    html: otpHtml
  });

  if (mailResult.success) {
    return res.json({ message: 'OTP Sent successfully to your email.' });
  }

  console.warn(`[OTP Notice] Direct delivery returned warning for ${cleanEmail}. Internal OTP generated.`);
  return res.json({
    message: 'OTP Sent',
    ...(process.env.NODE_ENV === 'development' ? { debugOtp: otp } : {})
  });
});

router.post('/api/auth/verify-otp', authLimiter, botProtection, async (req, res) => {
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
    console.error('OTP Verify Error:', err);
    return res.status(500).json({ error: 'Failed to verify OTP. Please try again.' });
  }
});

router.get('/api/auth/digilocker', (req, res) => {
  if (!process.env.DL_ID || !process.env.DL_SECRET) {
    return res.status(503).json({ error: 'DigiLocker integration is not configured.' });
  }
  const state = crypto.randomBytes(24).toString('hex');
  res.cookie('dl_oauth_state', state, getSecureCookieOptions(10 * 60 * 1000));
  const params = new URLSearchParams({
    client_id: process.env.DL_ID,
    response_type: 'code',
    state
  });
  return res.redirect(`https://api.digitallocker.gov.in/authorize?${params.toString()}`);
});

router.get('/api/auth/digilocker/callback', async (req, res) => {
  const clientUrl = getSafeClientUrl();
  const { code, state } = req.query;
  const expectedState = req.cookies?.dl_oauth_state;
  const { maxAge, ...clearOptions } = getSecureCookieOptions(0);
  res.clearCookie('dl_oauth_state', clearOptions);

  if (!clientUrl) {
    return res.status(500).json({ error: 'Server Configuration Error: CLIENT_URL is invalid or missing.' });
  }

  if (!code || !state || !expectedState || !safeCompare(String(state), String(expectedState))) {
    return res.redirect(`${clientUrl}/enrollment?kycSuccess=false`);
  }

  try {
    const tokenRes = await axios.post('https://api.digitallocker.gov.in/token', {
      code,
      client_id: process.env.DL_ID,
      client_secret: process.env.DL_SECRET,
      grant_type: 'authorization_code'
    });
    const profile = await axios.get('https://api.digitallocker.gov.in/user', {
      headers: { Authorization: `Bearer ${tokenRes.data.access_token}` }
    });
    const jwtSecret = process.env.JWT_SECRET;
    if (jwtSecret && profile?.data?.name) {
      const kycToken = jwt.sign(
        { kycVerified: true, name: profile.data.name, jti: crypto.randomUUID() },
        jwtSecret,
        { expiresIn: '15m' }
      );
      res.cookie('dl_kyc', kycToken, getSecureCookieOptions(15 * 60 * 1000));
    }
    return res.redirect(`${clientUrl}/enrollment?kycSuccess=true`);
  } catch (error) {
    console.error('DigiLocker Callback Error:', error.message);
    return res.redirect(`${clientUrl}/enrollment?kycSuccess=false`);
  }
});

router.post('/api/auth/forgot-password', authLimiter, botProtection, async (req, res) => {
  const genericResponse = {
    message: 'If an account with that email exists, a password reset link has been sent.'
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
    const user = agent ? null : await User.findOne({ email: cleanEmail });
    const account = agent || user;

    if (!account) {
      await recordAudit({
        req,
        action: 'PASSWORD_RESET_REQUEST',
        actorEmail: cleanEmail,
        status: 'IGNORED',
        details: { reason: 'Account not found' }
      });
      return res.status(200).json(genericResponse);
    }

    const accountType = agent ? 'AGENT' : 'USER';
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);

    await OtpVerification.findOneAndUpdate(
      { email: `reset:${accountType.toLowerCase()}:${cleanEmail}` },
      {
        otpHash: tokenHash,
        verified: false,
        attempts: 0,
        lastSentAt: new Date(),
        expiresAt
      },
      { upsert: true, new: true }
    );

    const resetUrl = buildResetUrl(rawToken);
    const safeName = escapeHtml(
      agent ? agent.name : `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Member'
    );

    const html = renderOfficialEmailHtml({
      title: 'Password Reset Request - Amanah Network',
      preheader: 'Reset your Amanah Network password within 15 minutes.',
      contentHtml: `
        <h2 style="color: #284D3D; margin-top: 0; font-size: 20px;">Password Reset Request</h2>
        <p>Hello ${safeName},</p>
        <p>We received a request to reset the password for <strong>${escapeHtml(cleanEmail)}</strong>.</p>
        ${resetUrl
          ? `<p style="margin: 20px 0;"><a href="${escapeHtml(resetUrl)}" style="background:#284D3D;color:#fff;padding:10px 18px;text-decoration:none;border-radius:4px;font-weight:bold;">Reset Password</a></p>`
          : ''
        }
        <p style="font-size: 13px; color: #475569;">Reset Token (expires in 15 minutes): <code>${escapeHtml(rawToken)}</code></p>
        <p style="font-size: 12px; color: #64748b;">If you did not request this, ignore this email. Your current password remains unchanged.</p>
      `,
      footerNote: 'Amanah Network Security'
    });

    await sendMailHelper({
      to: cleanEmail,
      subject: 'Amanah Network Password Reset',
      text: resetUrl
        ? `Reset your password (valid 15 minutes): ${resetUrl}`
        : `Your password reset token (valid 15 minutes): ${rawToken}`,
      html
    });

    await recordAudit({
      req,
      action: 'PASSWORD_RESET_REQUEST',
      actorId: account._id,
      actorEmail: cleanEmail,
      actorRole: agent ? 'AGENT' : user.role || 'USER',
      status: 'SUCCESS'
    });

    return res.status(200).json(genericResponse);
  } catch (error) {
    console.error('Forgot Password Error:', error);
    return res.status(200).json(genericResponse);
  }
});

router.post('/api/auth/reset-password', authLimiter, botProtection, async (req, res) => {
  try {
    await connectDB();
    const { token, newPassword, totpCode } = req.body || {};

    if (!token || typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token.trim())) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }
    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res
        .status(400)
        .json({ error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }

    const expectedHash = hashResetToken(token.trim().toLowerCase());
    const resetRecords = await OtpVerification.find({
      email: /^reset:(agent|user):/i,
      expiresAt: { $gt: new Date() }
    });

    const matchedRecord = resetRecords.find(
      (rec) => rec.otpHash && safeCompare(rec.otpHash, expectedHash)
    );

    if (!matchedRecord) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }

    const parts = matchedRecord.email.split(':');
    const accountType = parts[1];
    const cleanEmail = parts.slice(2).join(':');

    const account =
      accountType === 'agent'
        ? await AuthorizedAgent.findOne({ email: cleanEmail }).select('+totpSecretEncrypted')
        : await User.findOne({ email: cleanEmail });

    if (!account) {
      return res.status(400).json({ error: 'Invalid or expired reset token.' });
    }

    if (accountType === 'agent' && account.totpEnabled) {
      const cleanTotp = String(totpCode || '').replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanTotp)) {
        return res.status(403).json({ error: '6-digit authenticator code is required.' });
      }
      // Wire your existing decryptTotpSecret + TOTP verification helper here before saving.
      if (!account.totpSecretEncrypted) {
        return res.status(403).json({ error: 'MFA configuration is incomplete.' });
      }
    }

    account.password = newPassword;
    account.tokenVersion = (account.tokenVersion ?? 0) + 1;
    account.failedLoginAttempts = 0;
    account.lockUntil = null;
    await account.save();

    await OtpVerification.deleteOne({ _id: matchedRecord._id });

    const { maxAge, ...clearOptions } = getSecureCookieOptions(0);
    res.clearCookie('token', clearOptions);
    res.clearCookie('stepUpToken', clearOptions);

    await recordAudit({
      req,
      action: 'PASSWORD_RESET_COMPLETE',
      actorId: account._id,
      actorEmail: cleanEmail,
      actorRole: accountType === 'agent' ? 'AGENT' : account.role || 'USER',
      status: 'SUCCESS'
    });

    return res.status(200).json({ message: 'Password updated successfully. Please log in again.' });
  } catch (error) {
    console.error('Reset Password Error:', error);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

export default router;