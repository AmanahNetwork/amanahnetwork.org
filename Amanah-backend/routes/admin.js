import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { body, validationResult } from 'express-validator';
import adminAuth from '../middleware/adminAuth.js';
import User from '../models/User.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import Ledger from '../models/Ledger.js';
import Donation from '../models/Donation.js';
import AuditLog from '../models/AuditLog.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions } from '../config/env.js';
import { recordAudit } from '../utils/auditLogger.js';
import {
  escapeHtml,
  escapeRegex,
  safeCompare,
  validateEmailAddress,
  validatePhoneNumber
} from '../utils/security.js';
import { apiLimiter, authLimiter, ledgerEmailLimiter } from '../middleware/rateLimiters.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';

const router = express.Router();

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
    query.actionType = { $regex: new RegExp(`^${escapeRegex(actionType)}$`, 'i') };
  }
  return query;
};

router.post('/api/admin/create-member', apiLimiter, adminAuth, async (req, res) => {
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

    const cleanEmail = emailCheck.email;
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const newAdmin = new User({
      firstName: String(firstName).trim(),
      lastName: String(lastName).trim(),
      email: cleanEmail,
      mobileNumber: mobileNumber ? String(mobileNumber).trim() : '',
      role: 'ADMIN',
      verificationToken,
      isVerified: false
    });
    await newAdmin.save();

    await recordAudit({
      req,
      action: 'CREATE_MEMBER',
      actorId: req.user?._id,
      actorEmail: req.user?.email,
      targetResource: cleanEmail,
      status: 'SUCCESS'
    });

    return res.status(201).json({
      message: 'Admin member provisioned. Account requires verification onboarding before activation.'
    });
  } catch (error) {
    console.error('Create Member Error:', error);
    return res.status(400).json({ error: 'Failed to create admin member.' });
  }
});

router.post(
  '/api/admin/enroll-agent',
  authLimiter,
  adminAuth,
  [
    body('email').isEmail().normalizeEmail(),
    body('name').trim().isLength({ max: 25 }).withMessage('Full Name cannot exceed 25 characters.').escape()
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0]?.msg || 'Validation error' });
    }
    const { name, email, password, kyc } = req.body || {};

    if (name && String(name).trim().length > 25) {
      return res.status(400).json({ error: 'Full Name cannot exceed 25 characters.' });
    }

    if (req.user?.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Unauthorized: Administrator session required.' });
    }

    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) {
      return res.status(400).json({ error: emailCheck.error });
    }
    const cleanEmail = emailCheck.email;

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
        name,
        email: cleanEmail,
        password,
        kyc: kyc || {}
      });

      await newAgent.save();
      await OtpVerification.deleteOne({ email: cleanEmail });

      await recordAudit({
        req,
        action: 'ENROLL_AGENT',
        targetResource: cleanEmail,
        status: 'SUCCESS'
      });

      return res.status(201).json({ message: 'Agent enrolled successfully.' });
    } catch (error) {
      console.error('Enrollment Error:', error);
      if (error.code === 11000) {
        return res.status(400).json({ error: 'Enrollment failed. Email already exists in the system.' });
      }
      return res.status(400).json({ error: 'Enrollment failed: ' + error.message });
    }
  }
);

router.post('/api/admin/verify-vault', authLimiter, async (req, res) => {
  const { key } = req.body;
  const adminKey = (process.env.ADMIN_KEY || '').trim();
  const inputKey = (key || '').trim();
  if (adminKey && inputKey && safeCompare(inputKey, adminKey)) {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });
    }
    const systemAdminId = process.env.SYSTEM_ADMIN_ID || 'system_master_admin';
    const token = jwt.sign(
      { id: systemAdminId, role: 'ADMIN', vaultUnlocked: true },
      jwtSecret,
      { expiresIn: '1h' }
    );
    res.cookie('token', token, getSecureCookieOptions(3600000));
    await recordAudit({ req, action: 'VAULT_UNLOCKED', actorId: systemAdminId, status: 'SUCCESS' });
    return res.status(200).json({ unlocked: true });
  }
  await recordAudit({ req, action: 'VAULT_UNLOCKED', status: 'FAILED' });
  return res.status(403).json({ error: 'Invalid Governance Key' });
});

router.get('/api/admin/check-access', adminAuth, (req, res) => {
  res.status(200).json({ authorized: true, user: { id: req.user?._id, role: req.user?.role } });
});

router.get('/api/admin/ledger', adminAuth, async (req, res) => {
  try {
    await connectDB();
    const query = buildLedgerQuery(req.query);
    const ledgerEntries = await Ledger.find(query).sort({ timestamp: -1 });
    return res.status(200).json(ledgerEntries);
  } catch (error) {
    console.error('CRITICAL_LEDGER_ERROR:', error);
    return res.status(500).json({ message: 'Error fetching ledger', error: error.message });
  }
});

router.post('/api/admin/send-ledger-email', ledgerEmailLimiter, adminAuth, async (req, res) => {
  const { recipientEmail, from, to, actionType } = req.body;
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
      Ledger.find(query).sort({ timestamp: -1 }).limit(500)
    ]);

    const totalsMap = Object.fromEntries(totalsAgg.map((t) => [t._id, t.total]));
    const totalReceived = totalsMap.RECEIVED || 0;
    const totalSpent = totalsMap.SPENT || 0;

    const rows = ledgerEntries
      .map(
        (e) => `
      <tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${new Date(e.timestamp).toLocaleString('en-IN')}</td>
        <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; color: ${e.actionType === 'RECEIVED' ? '#2e7d32' : '#c62828'};">${e.actionType}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(e.target)}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">₹${e.amount.toLocaleString()}</td>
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
    console.error('Send Ledger Email Error:', error);
    return res.status(500).json({ error: error.message || 'Failed to send ledger email.' });
  }
});

router.get('/api/donations', adminAuth, async (req, res) => {
  try {
    await connectDB();
    const donations = await Donation.find().select('-__v');
    return res.status(200).json(donations);
  } catch {
    return res.status(500).json({ error: 'Failed to fetch donations.' });
  }
});

router.get('/api/admin/analytics', adminAuth, async (req, res) => {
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
    console.error('Analytics Route Error:', error);
    return res.status(500).json({ error: 'Failed to load analytics data' });
  }
});

router.get('/api/admin/audit-logs', adminAuth, async (req, res) => {
  try {
    await connectDB();
    const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(100).select('-__v');
    return res.status(200).json(logs);
  } catch (error) {
    console.error('Audit Logs Retrieval Error:', error);
    return res.status(500).json({ error: 'Failed to retrieve audit trail.' });
  }
});

export default router;
