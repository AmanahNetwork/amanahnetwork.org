import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import ConsentRecord from '../models/ConsentRecord.js';
import PrivacyRequest from '../models/PrivacyRequest.js';
import { connectDB } from '../config/db.js';
import { getOtpSecret } from '../config/env.js';
import { consentSchema, privacyRequestSchema, privacyUpdateSchema } from '../config/schemas.js';
import { validateBody } from '../middleware/validate.js';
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
const ALLOWED_ACTIONS = new Set(['GRANTED', 'UPDATED', 'WITHDRAWN']);
const ALLOWED_STATUSES = new Set(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']);

/** @param {unknown} action */
const normalizeAction = (action) => {
  const upper = String(action || 'GRANTED').toUpperCase();
  return ALLOWED_ACTIONS.has(upper) ? upper : 'GRANTED';
};

router.post(
  '/api/privacy/consent',
  apiLimiter,
  botProtection,
  validateBody(consentSchema),
  async (req, res) => {
    try {
      const { subjectId, policyVersion, analytics, functional, action } =
        /** @type {{
          subjectId?: string,
          policyVersion?: string,
          analytics?: boolean,
          functional?: boolean,
          action?: string
        }} */ (req.validatedBody);
      const subjectHash = crypto
        .createHmac('sha256', getOtpSecret())
        .update(subjectId || req.ip || 'anonymous')
        .digest('hex');

      await connectDB();
      const record = await ConsentRecord.create({
        subjectHash,
        policyVersion,
        essential: true,
        analytics,
        functional,
        action: normalizeAction(action),
        ipAddress: String(req.ip || '').slice(0, 64),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 255)
      });
      return res.status(201).json({ consentId: record._id, action: record.action });
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : err },
        'Failed to save consent record'
      );
      return res.status(500).json({ error: 'Unable to record consent preference.' });
    }
  }
);

router.post(
  '/api/privacy/request',
  contactLimiter,
  botProtection,
  validateBody(privacyRequestSchema),
  async (req, res) => {
    const { email, requestType, details } =
      /** @type {{ email: string, requestType: string, details?: string }} */ (req.validatedBody);
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

    try {
      await connectDB();
      const doc = await PrivacyRequest.create({
        requesterEmail: emailCheck.email,
        requestType,
        details,
        status: 'OPEN'
      });
      await recordAudit({
        req,
        action: 'PRIVACY_REQUEST_CREATED',
        actorEmail: emailCheck.email,
        targetResource: String(doc._id),
        status: 'SUCCESS',
        details: { requestType }
      });
      return res.status(201).json({
        requestId: doc._id,
        status: doc.status,
        dueAt: doc.dueAt,
        message: 'Your privacy request has been logged for review.'
      });
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : err },
        'Privacy request creation failed'
      );
      return res.status(500).json({ error: 'Failed to submit privacy request.' });
    }
  }
);

/** @param {Record<string, unknown> | undefined} query */
const parsePrivacyPagination = (query) => {
  const page = Math.max(1, Number.parseInt(String(query?.page ?? ''), 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(String(query?.limit ?? ''), 10) || 50));
  const status = typeof query?.status === 'string' ? query.status.trim().toUpperCase() : '';
  return { page, limit, filter: ALLOWED_STATUSES.has(status) ? { status } : {} };
};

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
      const { page, limit, filter } = parsePrivacyPagination(req.query);
      const [items, total, overdueCount] = await Promise.all([
        PrivacyRequest.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select('-__v')
          .lean(),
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
      logger.error({ err: err instanceof Error ? err.message : err }, 'Privacy request list error');
      return res.status(500).json({ error: 'Failed to fetch privacy requests.' });
    }
  }
);

/** @param {AuthPrincipal | undefined} user */
const resolveActorLabel = (user) => user?.email || String(user?._id || '');

/**
 * @param {string} status
 * @param {string} resolutionNote
 * @param {AuthPrincipal | undefined} user
 */
const buildResolutionUpdate = (status, resolutionNote, user) => ({
  status,
  resolutionNote,
  resolvedBy: resolveActorLabel(user),
  resolvedAt: ['COMPLETED', 'REJECTED'].includes(status) ? new Date() : null
});

router.patch(
  '/api/admin/privacy/requests/:id',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  validateBody(privacyUpdateSchema),
  async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id))
      return res.status(400).json({ error: 'Invalid privacy request ID.' });

    const { status, resolutionNote } =
      /** @type {{ status: string, resolutionNote?: string }} */ (req.validatedBody);
    try {
      await connectDB();
      const updated = await PrivacyRequest.findByIdAndUpdate(
        id,
        { $set: buildResolutionUpdate(status, resolutionNote ?? '', req.user) },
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
      logger.error(
        { err: err instanceof Error ? err.message : err },
        'Privacy request update error'
      );
      return res.status(500).json({ error: 'Failed to update privacy request.' });
    }
  }
);

export default router;
