import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import ConsentRecord from '../models/ConsentRecord.js';
import PrivacyRequest from '../models/PrivacyRequest.js';
import { connectDB } from '../config/db.js';
import { botProtection } from '../middleware/security.js';
import { apiLimiter, contactLimiter } from '../middleware/rateLimiters.js';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress } from '../utils/security.js';
import logger from '../utils/logger.js';

const router = express.Router();

const ALLOWED_REQUEST_TYPES = new Set(['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAW_CONSENT']);
const ALLOWED_STATUSES = new Set(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']);

// Record cookie/privacy consent server-side for DPDP auditability
router.post('/api/privacy/consent', apiLimiter, botProtection, async (req, res) => {
  try {
    const {
      subjectId,
      policyVersion = '1.0',
      analytics = false,
      functional = false,
      action = 'GRANTED'
    } = req.body || {};

    const cleanAction = ['GRANTED', 'UPDATED', 'WITHDRAWN'].includes(String(action).toUpperCase())
      ? String(action).toUpperCase()
      : 'GRANTED';

    const subjectSeed = String(subjectId || req.ip || 'anonymous');
    const subjectHash = crypto.createHash('sha256').update(subjectSeed).digest('hex');

    await connectDB();
    const record = await ConsentRecord.create({
      subjectHash,
      policyVersion: String(policyVersion).slice(0, 32),
      essential: true,
      analytics: Boolean(analytics),
      functional: Boolean(functional),
      action: cleanAction,
      ipAddress: String(req.ip || '').slice(0, 64),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 255)
    });

    return res.status(201).json({ consentId: record._id, action: record.action });
  } catch (err) {
    logger.error({ err: err?.message || err }, 'Failed to save consent record');
    return res.status(500).json({ error: 'Unable to record consent preference.' });
  }
});

// Public DPDP data-principal rights request submission (access / correction / erasure / withdraw consent)
router.post('/api/privacy/request', contactLimiter, botProtection, async (req, res) => {
  const { email, requestType, details = '' } = req.body || {};
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }
  const cleanType = String(requestType || '').trim().toUpperCase();
  if (!ALLOWED_REQUEST_TYPES.has(cleanType)) {
    return res.status(400).json({
      error: 'requestType must be one of ACCESS, CORRECTION, ERASURE, WITHDRAW_CONSENT.'
    });
  }

  try {
    await connectDB();
    const doc = await PrivacyRequest.create({
      requesterEmail: emailCheck.email,
      requestType: cleanType,
      details: String(details || '').trim().slice(0, 2000),
      status: 'OPEN'
    });

    await recordAudit({
      req,
      action: 'PRIVACY_REQUEST_CREATED',
      actorEmail: emailCheck.email,
      targetResource: String(doc._id),
      status: 'SUCCESS',
      details: { requestType: cleanType }
    });

    return res.status(201).json({
      requestId: doc._id,
      status: doc.status,
      dueAt: doc.dueAt,
      message: 'Your privacy request has been logged for review.'
    });
  } catch (err) {
    logger.error({ err: err?.message || err }, 'Privacy request creation failed');
    return res.status(500).json({ error: 'Failed to submit privacy request.' });
  }
});

router.get(
  '/api/admin/privacy/requests',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const page = Math.max(1, Number.parseInt(req.query?.page, 10) || 1);
      const limit = Math.min(200, Math.max(1, Number.parseInt(req.query?.limit, 10) || 50));
      const status = typeof req.query?.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const filter = ALLOWED_STATUSES.has(status) ? { status } : {};

      const [items, total, overdueCount] = await Promise.all([
        PrivacyRequest.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('-__v').lean(),
        PrivacyRequest.countDocuments(filter),
        PrivacyRequest.countDocuments({
          status: { $in: ['OPEN', 'IN_PROGRESS'] },
          dueAt: { $lt: new Date() }
        })
      ]);

      return res.status(200).json({
        items,
        sla: { overdueCount },
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
      });
    } catch (err) {
      logger.error({ err: err?.message || err }, 'Privacy request list error');
      return res.status(500).json({ error: 'Failed to fetch privacy requests.' });
    }
  }
);

router.patch(
  '/api/admin/privacy/requests/:id',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid privacy request ID.' });
    }
    const status = String(req.body?.status || '').trim().toUpperCase();
    if (!ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid privacy request status.' });
    }
    const resolutionNote = String(req.body?.resolutionNote || '').trim().slice(0, 1000);

    try {
      await connectDB();
      const updated = await PrivacyRequest.findByIdAndUpdate(
        id,
        {
          $set: {
            status,
            resolutionNote,
            resolvedBy: req.user?.email || String(req.user?._id || ''),
            resolvedAt: ['COMPLETED', 'REJECTED'].includes(status) ? new Date() : null
          }
        },
        { returnDocument: 'after' }
      ).lean();

      if (!updated) return res.status(404).json({ error: 'Privacy request not found.' });

      await recordAudit({
        req,
        action: 'PRIVACY_REQUEST_UPDATED',
        actorId: req.user?._id,
        actorEmail: req.user?.email,
        targetResource: id,
        status: 'SUCCESS',
        details: { status }
      });

      return res.status(200).json({ requestId: updated._id, status: updated.status });
    } catch (err) {
      logger.error({ err: err?.message || err }, 'Privacy request update error');
      return res.status(500).json({ error: 'Failed to update privacy request.' });
    }
  }
);

export default router;
