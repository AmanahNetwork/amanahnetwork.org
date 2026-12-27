import express from 'express';
import mongoose from 'mongoose';
import AidRequest from '../models/AidRequest.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, validateEmailAddress } from '../utils/security.js';
import { botProtection } from '../middleware/security.js';
import { apiLimiter, contactLimiter } from '../middleware/rateLimiters.js';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
import { AID_REQUEST_WORKFLOW, assertTransition } from '../services/stateMachine.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import logger from '../utils/logger.js';

const router = express.Router();

const parsePagination = (query, { defaultLimit = 50, maxLimit = 200 } = {}) => {
  const page = Math.max(1, Number.parseInt(query?.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query?.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
};

router.post('/api/disbursements/request', contactLimiter, botProtection, async (req, res) => {
  const { beneficiaryEmail, projectTitle, amountRequested, justificationQuery } = req.body || {};

  const emailCheck = validateEmailAddress(beneficiaryEmail);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }

  const cleanTitle = typeof projectTitle === 'string' ? projectTitle.trim() : '';
  if (!cleanTitle || cleanTitle.length > 120) {
    return res.status(400).json({ error: 'Project title must be between 1 and 120 characters.' });
  }

  const numericAmount = Number(amountRequested);
  if (!Number.isFinite(numericAmount) || numericAmount < 1 || numericAmount > 10000000) {
    return res.status(400).json({ error: 'Requested amount must be between 1 and 1,00,00,000.' });
  }

  const cleanJustification = typeof justificationQuery === 'string' ? justificationQuery.trim() : '';
  if (!cleanJustification || cleanJustification.length > 2000) {
    return res.status(400).json({ error: 'Justification must be between 1 and 2000 characters.' });
  }

  try {
    await connectDB();
    const doc = await AidRequest.create({
      beneficiaryEmail: emailCheck.email,
      projectTitle: cleanTitle,
      amountRequested: numericAmount,
      justificationQuery: cleanJustification,
      status: 'PENDING'
    });

    await recordAudit({
      req,
      action: 'AID_REQUEST_CREATED',
      actorEmail: emailCheck.email,
      targetResource: String(doc._id),
      status: 'SUCCESS',
      details: { amountRequested: numericAmount }
    });

    return res.status(201).json({
      message: 'Allocation proposal logged for board analysis.',
      requestId: doc._id,
      status: doc.status
    });
  } catch (error) {
    logger.error({ err: error?.message || error }, 'Aid request creation error');
    return res.status(500).json({ error: 'Failed to submit allocation request.' });
  }
});

router.get(
  '/api/admin/disbursements/requests',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
      const status = typeof req.query?.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const filter = AID_REQUEST_WORKFLOW.states.includes(status)
        ? { status }
        : {};

      const [items, total] = await Promise.all([
        AidRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('-__v').lean(),
        AidRequest.countDocuments(filter)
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
      logger.error({ err: error?.message || error }, 'Aid request listing error');
      return res.status(500).json({ error: 'Failed to load aid requests.' });
    }
  }
);

router.post(
  '/api/admin/disbursements/requests/:id/transition',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  (req, res, next) => {
    // ADMIN actions require vault step-up; AGENT can only run roles explicitly allowed by stateMachine
    if (req.user?.role === 'ADMIN') return requireVaultStepUp(req, res, next);
    if (req.user?.role === 'AGENT') return next();
    return res.status(403).json({ error: 'Insufficient role for workflow transition.' });
  },
  async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid aid request ID.' });
    }

    const toStatus = String(req.body?.toStatus || '').trim().toUpperCase();
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    const idempotencyKey = String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim().slice(0, 128);
    const linkedTransferId = req.body?.linkedTransferId && mongoose.Types.ObjectId.isValid(req.body.linkedTransferId)
      ? req.body.linkedTransferId
      : null;

    if (!toStatus) {
      return res.status(400).json({ error: 'toStatus is required.' });
    }

    try {
      await connectDB();
      const current = await AidRequest.findById(id).lean();
      if (!current) {
        return res.status(404).json({ error: 'Aid request not found.' });
      }

      if (idempotencyKey && Array.isArray(current.history)) {
        const replayed = current.history.find((h) => h.idempotencyKey === idempotencyKey);
        if (replayed) {
          return res.status(200).json({
            idempotent: true,
            requestId: current._id,
            status: current.status,
            transition: replayed
          });
        }
      }

      const actorRole = String(req.user?.role || '').toUpperCase();
      const check = assertTransition(AID_REQUEST_WORKFLOW, current.status, toStatus, actorRole);
      if (!check.ok) {
        const statusCode = check.code === 'FORBIDDEN_ROLE' ? 403 : 409;
        return res.status(statusCode).json({ error: check.error, code: check.code });
      }

      const now = new Date();
      const event = {
        from: current.status,
        to: toStatus,
        actorId: req.user?._id ? String(req.user._id) : null,
        actorRole,
        note,
        idempotencyKey: idempotencyKey || null,
        at: now
      };

      // Atomic conditional update ensures concurrent transitions cannot race
      const updated = await AidRequest.findOneAndUpdate(
        { _id: id, status: current.status },
        {
          $set: {
            status: toStatus,
            statusChangedAt: now,
            slaEscalatedAt: null,
            decisionNote: note || current.decisionNote || '',
            decidedBy: req.user?.email || (req.user?._id ? String(req.user._id) : null),
            ...(linkedTransferId ? { linkedTransferId } : {})
          },
          $push: { history: event }
        },
        { returnDocument: 'after' }
      ).lean();

      if (!updated) {
        return res.status(409).json({
          error: 'Aid request state changed concurrently. Refresh and retry.'
        });
      }

      await recordAudit({
        req,
        action: 'AID_REQUEST_TRANSITION',
        actorId: req.user?._id,
        actorEmail: req.user?.email,
        actorRole,
        targetResource: String(updated._id),
        status: 'SUCCESS',
        details: { from: current.status, to: toStatus, note }
      });

      if (updated.beneficiaryEmail) {
        try {
          const org = getOrgConfig();
          const safeTitle = escapeHtml(updated.projectTitle);
          const safeStatus = escapeHtml(toStatus.replace(/_/g, ' '));
          const safeNote = note ? `<p><strong>Note:</strong> ${escapeHtml(note)}</p>` : '';
          await sendMailHelper({
            to: updated.beneficiaryEmail,
            subject: `Aid Request Status Update (${toStatus}) - ${org.name}`,
            html: renderOfficialEmailHtml({
              title: `Aid Request Update - ${org.name}`,
              preheader: `Your request "${updated.projectTitle}" moved to ${toStatus}.`,
              contentHtml: `<h2 style="color:${escapeHtml(org.primaryColor)};margin-top:0;">Status Updated: ${safeStatus}</h2><p>Your request for <strong>${safeTitle}</strong> is now <strong>${safeStatus}</strong>.</p>${safeNote}`
            }),
            text: `Your aid request "${updated.projectTitle}" moved to ${toStatus}.${note ? ` Note: ${note}` : ''}`
          });
        } catch (mailErr) {
          logger.error({ err: mailErr?.message || mailErr }, 'Aid request status email warning');
        }
      }

      return res.status(200).json({
        requestId: updated._id,
        from: current.status,
        status: updated.status,
        statusChangedAt: updated.statusChangedAt
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Aid request transition error');
      return res.status(500).json({ error: 'Failed to transition aid request.' });
    }
  }
);

export default router;
