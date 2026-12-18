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

router.post('/api/auth/login', authLimiter, botProtection, async (req, res) => {
  try {
    await connectDB();
    const { email, password } = req.body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required strings.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });
    }

    // 1. Check AuthorizedAgent collection
    const agent = await AuthorizedAgent.findOne({ email: cleanEmail }).select('+password');
    if (agent) {
      if (agent.password) {
        const isMatch = await bcrypt.compare(password, agent.password);
        if (isMatch) {
          const token = jwt.sign({ id: agent._id, role: 'AGENT' }, jwtSecret, { expiresIn: '1h' });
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
      await recordAudit({
        req,
        action: 'LOGIN_FAILED',
        actorEmail: cleanEmail,
        actorRole: 'AGENT',
        status: 'FAILED',
        details: { reason: 'Invalid password credentials' }
      });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // 2. Check User collection (Admin / Standard User)
    const user = await User.findOne({ email: cleanEmail }).select('+password');
    if (user && user.isVerified) {
      if (!user.password) {
        return res.status(401).json({ error: 'Password login not enabled for this account. Please verify via OTP.' });
      }
      const isMatch = await bcrypt.compare(password, user.password);
      if (isMatch) {
        const token = jwt.sign({ id: user._id, role: user.role || 'USER' }, jwtSecret, { expiresIn: '1h' });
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
          user: { id: user._id, name: `${user.firstName} ${user.lastName}`, email: user.email, role: user.role }
        });
      }
    }

    await recordAudit({
      req,
      action: 'LOGIN_FAILED',
      actorEmail: cleanEmail,
      actorRole: user?.role || 'USER',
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
  res.clearCookie('token', clearOptions);
  await recordAudit({ req, action: 'LOGOUT', status: 'SUCCESS' });
  res.status(200).json({ message: 'Logged out successfully' });
});

// Self-service GDPR Data Deletion (requires authenticated user session)
router.post('/api/user/delete-data', userAuth, async (req, res) => {
  try {
    await connectDB();
    const userId = req.user?._id;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: Valid user session required for data deletion.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    user.firstName = 'Anonymized';
    user.lastName = 'User';
    user.email = `deleted_${Date.now()}_${crypto.randomBytes(4).toString('hex')}@anonymized.amanah`;
    user.mobileNumber = '';
    user.isVerified = false;
    await user.save();

    await recordAudit({
      req,
      action: 'GDPR_DATA_DELETION',
      actorId: userId,
      status: 'SUCCESS'
    });

    const { maxAge, ...clearOptions } = getSecureCookieOptions(0);
    res.clearCookie('token', clearOptions);
    return res.status(200).json({
      message: 'Personal identifying information has been successfully removed in compliance with privacy policies.'
    });
  } catch (error) {
    console.error('Data Deletion Error:', error);
    return res.status(500).json({ error: 'Failed to process data deletion request.' });
  }
});

router.post('/api/register', authLimiter, botProtection, async (req, res) => {
  try {
    await connectDB();
    const { firstName, lastName, email, mobileNumber, role } = req.body;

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
    const otpRecord = await OtpVerification.findOne({
      email: cleanEmail,
      verified: true,
      expiresAt: { $gt: new Date() }
    });
    if (!otpRecord) {
      return res.status(400).json({ error: 'Email address has not been verified via OTP.' });
    }

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(400).json({ error: 'An account with this email address already exists.' });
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
    await OtpVerification.deleteOne({ email: cleanEmail });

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
    return res.status(400).json({ error: error.message || 'Registration failed' });
  }
});

router.get('/api/verify/:token', async (req, res) => {
  try {
    await connectDB();
    const token = String(req.params.token || '').trim();
    if (!token) {
      return res.status(400).send('Invalid or expired token.');
    }
    const user = await User.findOneAndUpdate(
      { verificationToken: token },
      { isVerified: true, verificationToken: undefined }
    );
    if (!user) return res.status(400).send('Invalid or expired token.');
    return res.send('<h1>Account Verified!</h1>');
  } catch (error) {
    console.error('Token Verification Error:', error);
    return res.status(500).send('Verification service unavailable.');
  }
});

router.post('/api/auth/send-otp', otpLimiter, botProtection, async (req, res) => {
  const { email } = req.body;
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
  const { email, otp } = req.body;
  if (!email || !otp) return res.status(400).json({ error: 'Email and OTP are required' });
  const cleanEmail = String(email).toLowerCase().trim();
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

// DigiLocker OAuth with CSRF state cookie validation
router.get('/api/auth/digilocker', (req, res) => {
  if (!process.env.DL_ID) {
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
  const clientUrl = (process.env.CLIENT_URL || '').trim();
  const { code, state } = req.query;
  const expectedState = req.cookies?.dl_oauth_state;
  const { maxAge, ...clearOptions } = getSecureCookieOptions(0);
  res.clearCookie('dl_oauth_state', clearOptions);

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
    // Store verified KYC status in an HttpOnly cookie rather than leaking PII in redirect URL
    const jwtSecret = process.env.JWT_SECRET;
    if (jwtSecret && profile?.data?.name) {
      const kycToken = jwt.sign({ kycVerified: true, name: profile.data.name }, jwtSecret, { expiresIn: '15m' });
      res.cookie('dl_kyc', kycToken, getSecureCookieOptions(15 * 60 * 1000));
    }
    return res.redirect(`${clientUrl}/enrollment?kycSuccess=true`);
  } catch (error) {
    console.error('DigiLocker Callback Error:', error.message);
    return res.redirect(`${clientUrl}/enrollment?kycSuccess=false`);
  }
});

export default router;
