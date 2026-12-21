import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { body, validationResult } from 'express-validator';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
import User from '../models/User.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import Ledger from '../models/Ledger.js';
import Donation from '../models/Donation.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions, getSystemAdminId } from '../config/env.js';
import { recordAudit } from '../utils/auditLogger.js';
import { auditChainHealthCheck } from '../utils/auditChainHealthCheck.js';
import {
  escapeHtml,
  safeCompare,
  validateEmailAddress,
  validatePhoneNumber
} from '../utils/security.js';
import { apiLimiter, authLimiter, ledgerEmailLimiter, verifyVaultLimiter } from '../middleware/rateLimiters.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import { verifyAdminStepUp } from '../services/mfaService.js';
import logger from '../utils/logger.js';

const router = express.Router();

const ALLOWED_ACTION_TYPES = new Set(['RECEIVED', 'SPENT']);
const VAULT_STEP_UP_MS = 10 * 60 * 1000;

const normalizeEmail = (rawEmail) => {
  if (typeof rawEmail !== 'string') return '';
  const emailCheck = validateEmailAddress(rawEmail.trim());
  if (emailCheck?.valid && emailCheck.email) {
    return String(emailCheck.email).trim().toLowerCase();
  }
  return rawEmail.trim().toLowerCase();
};

const attachOptionalSessionUser = (req, _res, next) => {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) return next();

  let token = req.cookies?.token;
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
  }
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, jwtSecret);
    if (decoded?.id) {
      req.user = {
        _id: decoded.id,
        role: decoded.role,
        email: decoded.email
      };
    }
  } catch {
    // Ignore expired/invalid base token here; step-up verification still enforces MFA.
  }
  return next();
};

const parsePagination = (query, { defaultLimit = 50, maxLimit = 200 } = {}) => {
  const page = Math.max(1, Number.parseInt(query?.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query?.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
};

const buildLedgerQuery = ({ from, to, actionType }) => {
  const query = {};
  if (from && to && from !== 'undefined' && to !== 'undefined') {
    const startDate = new Date(from);
    const endDate = new Date(to);
    if (!isNaN(startDate.getTime()) && !isNaN(endDate.getTime())) {
      endDate.setUTCHours(23, 59, 59, 999);
      query.timestamp = { $gte: startDate, $lte: endDate };
    }
  }
  if (actionType && actionType !== 'ALL' && actionType !== 'undefined') {
    const normalized = String(actionType).trim().toUpperCase();
    if (ALLOWED_ACTION_TYPES.has(normalized)) {
      query.actionType = normalized;
    } else {
      query.actionType = '__INVALID__';
    }
  }
  return query;
};

const mintVaultCookies = (res, adminId, method) => {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    return { ok: false, status: 500, error: 'Server Configuration Error: JWT_SECRET missing' };
  }

  const subjectId = String(adminId);
  const stepUpExp = Math.floor((Date.now() + VAULT_STEP_UP_MS) / 1000);
  const token = jwt.sign(
    { id: subjectId, role: 'ADMIN', vaultUnlocked: true, authMethod: method, stepUpExp },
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

router.post(
  '/api/admin/create-member',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const { firstName, lastName, email, mobileNumber } = req.body;
      if (!firstName || !lastName || !email) {
        return res.status(400).json({ error: 'First Name, Last Name, and Email are required.' });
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

      const baseUrl = (process.env.APP_URL || process.env.CLIENT_URL || '').trim().replace(/\/$/, '');
      if (!baseUrl) {
        return res.status(500).json({ error: 'Server Configuration Error: APP_URL or CLIENT_URL missing.' });
      }

      const cleanFirstName = String(firstName).trim();
      const cleanLastName = String(lastName).trim();
      const cleanEmail = normalizeEmail(emailCheck.email);
      const verificationToken = crypto.randomBytes(32).toString('hex');

      const newAdmin = new User({
        firstName: cleanFirstName,
        lastName: cleanLastName,
        email: cleanEmail,
        mobileNumber: mobileNumber ? String(mobileNumber).trim() : '',
        role: 'ADMIN',
        verificationToken,
        isVerified: false
      });
      await newAdmin.save();

      const verifyUrl = `${baseUrl}/api/verify/${verificationToken}`;
      const mailRes = await sendMailHelper({
        to: cleanEmail,
        subject: 'Amanah Network Admin Invitation',
        html: renderOfficialEmailHtml({
          title: 'Admin Account Provisioned',
          preheader: 'Complete your Amanah Network administrator onboarding.',
          contentHtml: `<p>Hello ${escapeHtml(cleanFirstName)}, an admin account was provisioned for <strong>${escapeHtml(cleanEmail)}</strong>. Verify here: <a href="${escapeHtml(verifyUrl)}">${escapeHtml(verifyUrl)}</a></p>`
        }),
        text: `Verify your Amanah Network admin account: ${verifyUrl}`
      });

      await recordAudit({
        req,
        action: 'CREATE_MEMBER',
        actorId: req.user?._id,
        actorEmail: req.user?.email,
        targetResource: cleanEmail,
        status: 'SUCCESS',
        details: { inviteSent: Boolean(mailRes?.success) }
      });

      return res.status(201).json({
        message: mailRes?.success
          ? 'Admin member provisioned. Invitation email sent for activation.'
          : 'Admin member provisioned, but invitation email could not be delivered.',
        inviteSent: Boolean(mailRes?.success)
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Create member error');
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      return res.status(400).json({ error: 'Failed to create admin member.' });
    }
  }
);

router.post(
  '/api/admin/enroll-agent',
  authLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  [
    body('email').trim().isEmail().withMessage('Valid email is required.'),
    body('name').trim().isLength({ min: 1, max: 100 }).withMessage('Full Name must be between 1 and 100 characters.')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0]?.msg || 'Validation error' });
    }
    const { name, email, password, kyc } = req.body || {};

    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) {
      return res.status(400).json({ error: emailCheck.error });
    }
    const cleanEmail = normalizeEmail(emailCheck.email);

    const passwordRegex = /^(?=.*[A-Z])(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{6,}$/;
    if (!password || !passwordRegex.test(password)) {
      return res.status(400).json({
        error: 'Password must be at least 6 characters long, contain at least 1 uppercase letter (A-Z), and 1 special character (e.g. @, #, !).'
      });
    }

    try {
      await connectDB();
      const otpRecord = await OtpVerification.findOne({
        email: cleanEmail,
        verified: true,
        expiresAt: { $gt: new Date() }
      });
      if (!otpRecord) {
        return res.status(401).json({ error: 'Email not verified via OTP' });
      }

      const newAgent = new AuthorizedAgent({
        name: String(name).trim(),
        email: cleanEmail,
        password,
        kyc: kyc && typeof kyc === 'object' ? kyc : {}
      });

      await newAgent.save();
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
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'Enrollment failed. Email already exists in the system.' });
      }
      return res.status(400).json({ error: 'Enrollment failed.' });
    }
  }
);

router.post(
  '/api/admin/approve-agent',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  [
    body('email').optional().trim().isEmail().withMessage('Valid email is required.'),
    body('agentId').optional().isMongoId().withMessage('Invalid agentId format.')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0]?.msg || 'Validation error' });
    }

    const { agentId, email } = req.body || {};
    let cleanEmail = '';

    if (email) {
      const emailCheck = validateEmailAddress(email);
      if (!emailCheck.valid) {
        return res.status(400).json({ error: emailCheck.error });
      }
      cleanEmail = normalizeEmail(emailCheck.email);
    }

    if (!agentId && !cleanEmail) {
      return res.status(400).json({ error: 'Provide either agentId or email to approve an agent.' });
    }

    try {
      await connectDB();

      const filter = agentId ? { _id: agentId } : { email: cleanEmail };
      const agent = await AuthorizedAgent.findOne(filter);
      if (!agent) {
        return res.status(404).json({ error: 'Authorized agent not found.' });
      }

      if (agent.isVerified) {
        return res.status(200).json({
          message: 'Agent is already verified.',
          agent: {
            id: agent._id,
            name: agent.name,
            email: agent.email,
            isVerified: true
          }
        });
      }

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

      return res.status(200).json({
        message: 'Agent account verified and approved for login.',
        agent: {
          id: agent._id,
          name: agent.name,
          email: agent.email,
          isVerified: true
        }
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Approve agent error');
      return res.status(500).json({ error: 'Failed to approve agent account.' });
    }
  }
);

router.post(
  '/api/admin/verify-vault',
  verifyVaultLimiter,
  enforceAdminIpAllowlist,
  attachOptionalSessionUser,
  async (req, res) => {
    const { key, totpCode, email } = req.body || {};
    const normalizedTotp = typeof totpCode === 'string' ? totpCode.replace(/\s+/g, '') : '';

    try {
      await connectDB();

      if (normalizedTotp) {
        const verified = await verifyAdminStepUp({
          adminId: req.user?._id || req.admin?.id,
          email: email || req.user?.email,
          totpCode: normalizedTotp
        });

        if (!verified?.ok || !verified?.adminId) {
          await recordAudit({
            req,
            action: 'VAULT_UNLOCKED',
            status: 'FAILED',
            details: { reason: verified?.reason || 'Step-up failed' }
          });
          return res.status(401).json({ error: 'Invalid or expired TOTP code.' });
        }

        const method = verified.method || 'totp';
        const minted = mintVaultCookies(res, verified.adminId, method);
        if (!minted.ok) {
          return res.status(minted.status).json({ error: minted.error });
        }

        await recordAudit({
          req,
          action: 'VAULT_UNLOCKED',
          actorId: verified.adminId,
          status: 'SUCCESS',
          details: { method }
        });
        return res.status(200).json({ unlocked: true, method, stepUpExp: minted.stepUpExp });
      }

      if (process.env.NODE_ENV === 'production') {
        await recordAudit({
          req,
          action: 'VAULT_UNLOCKED',
          status: 'BLOCKED',
          details: { reason: 'Static key disabled in production' }
        });
        return res.status(403).json({
          error: 'Static vault key unlock is disabled in production. Use TOTP step-up.'
        });
      }

      const adminKey = (process.env.ADMIN_KEY || '').trim();
      const inputKey = typeof key === 'string' ? key.trim() : '';

      if (adminKey && inputKey && safeCompare(inputKey, adminKey)) {
        const systemAdminId = getSystemAdminId();
        const minted = mintVaultCookies(res, systemAdminId, 'static_key');
        if (!minted.ok) {
          return res.status(minted.status).json({ error: minted.error });
        }

        await recordAudit({
          req,
          action: 'VAULT_UNLOCKED',
          actorId: systemAdminId,
          status: 'SUCCESS',
          details: { method: 'static_key' }
        });
        return res.status(200).json({ unlocked: true, method: 'static_key', stepUpExp: minted.stepUpExp });
      }

      await recordAudit({ req, action: 'VAULT_UNLOCKED', status: 'FAILED' });
      return res.status(403).json({ error: 'Invalid Governance Key' });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Verify vault error');
      return res.status(500).json({ error: 'Failed to verify vault step-up.' });
    }
  }
);

router.get('/api/admin/check-access', enforceAdminIpAllowlist, adminAuth, (req, res) => {
  res.status(200).json({ authorized: true, user: { id: req.user?._id, role: req.user?.role } });
});

router.get(
  '/api/admin/reserve',
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
      return res.status(200).json({
        id: 'MAIN_INR',
        currency: reserve?.currency || 'INR',
        balance: reserve?.balance ?? 0,
        updatedAt: reserve?.updatedAt || null
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Reserve fetch error');
      return res.status(500).json({ error: 'Failed to load treasury reserve.' });
    }
  }
);

router.get(
  '/api/admin/ledger',
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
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
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit))
        }
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Ledger fetch error');
      return res.status(500).json({ error: 'Error fetching ledger.' });
    }
  }
);

router.post(
  '/api/admin/send-ledger-email',
  ledgerEmailLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    const { recipientEmail, from, to, actionType } = req.body || {};
    const emailCheck = validateEmailAddress(recipientEmail);
    if (!emailCheck.valid) {
      return res.status(400).json({ error: emailCheck.error });
    }

    try {
      await connectDB();
      const query = buildLedgerQuery({ from, to, actionType });

      const [totalsAgg, ledgerEntries] = await Promise.all([
        Ledger.aggregate([
          { $match: query },
          { $group: { _id: '$actionType', total: { $sum: '$amount' } } }
        ]),
        Ledger.find(query).sort({ timestamp: -1 }).limit(500).lean()
      ]);

      const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, t.total]));
      const totalReceived = totalsMap.RECEIVED || 0;
      const totalSpent = totalsMap.SPENT || 0;

      const rows = ledgerEntries
        .map(
          (e) => `
      <tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${new Date(e.timestamp).toLocaleString('en-IN')}</td>
        <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; color: ${e.actionType === 'RECEIVED' ? '#2e7d32' : '#c62828'};">${escapeHtml(String(e.actionType))}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(e.target)}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">₹${Number(e.amount).toLocaleString('en-IN')}</td>
        <td style="padding: 8px; border: 1px solid #ddd; font-family: monospace; font-size: 11px;">${escapeHtml(e.transactionId)}</td>
      </tr>
    `
        )
        .join('');

      const reportHtml = renderOfficialEmailHtml({
        title: `Amanah Audit Ledger Report (${new Date().toLocaleDateString('en-IN')})`,
        preheader: `Official Amanah Network cryptographic audit report. Total entries: ${ledgerEntries.length}.`,
        contentHtml: `
        <h2 style="color: #284D3D; margin-top: 0; font-size: 20px;">Cryptographic Audit Ledger Report</h2>
        <p style="margin: 4px 0 16px; color: #64748b; font-size: 13px;">Generated on ${new Date().toLocaleString('en-IN')} &bull; Total entries: <strong>${ledgerEntries.length}</strong></p>

        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin: 20px 0; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 15px;">
          <tr>
            <td style="padding: 10px; text-align: center;">
              <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Total Received</div>
              <div style="font-size: 20px; font-weight: 800; color: #166534; margin-top: 4px;">₹${totalReceived.toLocaleString('en-IN')}</div>
            </td>
            <td style="padding: 10px; text-align: center; border-left: 1px solid #e2e8f0;">
              <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Total Disbursed</div>
              <div style="font-size: 20px; font-weight: 800; color: #991b1b; margin-top: 4px;">₹${totalSpent.toLocaleString('en-IN')}</div>
            </td>
            <td style="padding: 10px; text-align: center; border-left: 1px solid #e2e8f0;">
              <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Current Reserve</div>
              <div style="font-size: 20px; font-weight: 800; color: #1e40af; margin-top: 4px;">₹${(totalReceived - totalSpent).toLocaleString('en-IN')}</div>
            </td>
          </tr>
        </table>

        <div style="overflow-x: auto; margin-top: 20px;">
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr style="background-color: #284D3D; color: #ffffff; text-align: left;">
                <th style="padding: 10px; border: 1px solid #e2e8f0;">Date</th>
                <th style="padding: 10px; border: 1px solid #e2e8f0;">Action</th>
                <th style="padding: 10px; border: 1px solid #e2e8f0;">Target</th>
                <th style="padding: 10px; border: 1px solid #e2e8f0;">Amount</th>
                <th style="padding: 10px; border: 1px solid #e2e8f0;">Txn ID</th>
              </tr>
            </thead>
            <tbody>
              ${rows || '<tr><td colspan="5" style="padding: 15px; text-align: center; color: #888;">No ledger entries found.</td></tr>'}
            </tbody>
          </table>
        </div>
      `,
        footerNote: 'Amanah Governance System &bull; Cryptographically Verified Ledger'
      });

      const mailRes = await sendMailHelper({
        to: emailCheck.email,
        subject: `Amanah Audit Ledger Report (${new Date().toLocaleDateString('en-IN')})`,
        fromName: 'Amanah Governance',
        html: reportHtml,
        text: `Amanah Audit Ledger Report generated on ${new Date().toLocaleDateString('en-IN')}.\nTotal records: ${ledgerEntries.length}\nTotal Received: INR ${totalReceived}\nTotal Disbursed: INR ${totalSpent}\nCurrent Reserve: INR ${totalReceived - totalSpent}.`
      });

      if (!mailRes.success) {
        return res.status(502).json({ error: mailRes.error || 'Failed to send ledger email via Resend.' });
      }

      return res.status(200).json({ message: `Ledger report sent successfully to ${emailCheck.email}` });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Send ledger email error');
      return res.status(500).json({ error: 'Failed to send ledger email.' });
    }
  }
);

router.get(
  '/api/donations',
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });

      const [items, total] = await Promise.all([
        Donation.find().sort({ createdAt: -1 }).skip(skip).limit(limit).select('-__v').lean(),
        Donation.countDocuments()
      ]);

      return res.status(200).json({
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit))
        }
      });
    } catch {
      return res.status(500).json({ error: 'Failed to fetch donations.' });
    }
  }
);

router.get(
  '/api/admin/analytics',
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  async (req, res) => {
    try {
      await connectDB();
      const totalsAgg = await Ledger.aggregate([
        { $group: { _id: '$actionType', total: { $sum: '$amount' } } }
      ]);
      const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, t.total]));
      const received = totalsMap.RECEIVED || 0;
      const spent = totalsMap.SPENT || 0;

      return res.json({
        totalDonated: received,
        totalSpent: spent,
        balance: received - spent
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Analytics route error');
      return res.status(500).json({ error: 'Failed to load analytics data' });
    }
  }
);

router.get(
  '/api/admin/audit-chain/health',
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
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
      return res.status(500).json({
        ok: false,
        error: 'Failed to verify audit chain integrity.'
      });
    }
  }
);

export default router;