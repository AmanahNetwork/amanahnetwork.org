import express from 'express';
import mongoose from 'mongoose';
import AidRequest from '../models/AidRequest.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { aidRequestSchema, aidTransitionSchema } from '../config/schemas.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml, validateEmailAddress } from '../utils/security.js';
import { botProtection } from '../middleware/security.js';
import { adminReadLimiter, apiLimiter, contactLimiter } from '../middleware/rateLimiters.js';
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

const authorizeTransitionActor = (req, res, next) => {
  if (req.user?.role === 'ADMIN') return requireVaultStepUp(req, res, next);
  if (req.user?.role === 'AGENT') return next();
  return res.status(403).json({ error: 'Insufficient role for workflow transition.' });
};

const notifyBeneficiaryStatus = async (updated, toStatus, note) => {
  if (!updated.beneficiaryEmail) return;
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
};

const findReplayEvent = (current, idempotencyKey) => {
  if (!idempotencyKey || !Array.isArray(current.history)) return null;
  return current.history.find((h) => h.idempotencyKey === idempotencyKey) || null;
};

const buildTransitionFields = ({ current, toStatus, note, user, linkedTransferId, now }) => ({
  status: toStatus,
  statusChangedAt: now,
  slaEscalatedAt: null,
  decisionNote: note || current.decisionNote || '',
  decidedBy: user?.email || (user?._id ? String(user._id) : null),
  ...(linkedTransferId ? { linkedTransferId } : {})
});

const applyAtomicTransition = async ({
  id,
  current,
  toStatus,
  actorRole,
  note,
  idempotencyKey,
  linkedTransferId,
  user
}) => {
  const now = new Date();
  const event = {
    from: current.status,
    to: toStatus,
    actorId: user?._id ? String(user._id) : null,
    actorRole,
    note,
    idempotencyKey: idempotencyKey || null,
    at: now
  };
  return AidRequest.findOneAndUpdate(
    { _id: { $eq: String(id) }, status: { $eq: String(current.status) } },
    {
      $set: buildTransitionFields({ current, toStatus, note, user, linkedTransferId, now }),
      $push: { history: event }
    },
    { returnDocument: 'after' }
  ).lean();
};

router.post(
  '/api/disbursements/request',
  contactLimiter,
  botProtection,
  validateBody(aidRequestSchema),
  async (req, res) => {
    const { beneficiaryEmail, projectTitle, amountRequested, justificationQuery } =
      req.validatedBody;
    const emailCheck = validateEmailAddress(beneficiaryEmail);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

    try {
      await connectDB();
      const doc = await AidRequest.create({
        beneficiaryEmail: emailCheck.email,
        projectTitle,
        amountRequested,
        justificationQuery,
        status: 'PENDING'
      });
      await recordAudit({
        req,
        action: 'AID_REQUEST_CREATED',
        actorEmail: emailCheck.email,
        targetResource: String(doc._id),
        status: 'SUCCESS',
        details: { amountRequested }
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
  }
);

router.get(
  '/api/admin/disbursements/requests',
  enforceAdminIpAllowlist,
  adminAuth,
  adminReadLimiter,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const { page, limit, skip } = parsePagination(req.query);
      const status =
        typeof req.query?.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const filter = AID_REQUEST_WORKFLOW.states.includes(status) ? { status } : {};
      const [items, total] = await Promise.all([
        AidRequest.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select('-__v')
          .lean(),
        AidRequest.countDocuments(filter)
      ]);
      return res.status(200).json({
        items,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
      });
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Aid request listing error');
      return res.status(500).json({ error: 'Failed to load aid requests.' });
    }
  }
);

const extractTransitionKey = (req) =>
  String(req.headers['idempotency-key'] || req.validatedBody?.idempotencyKey || '')
    .trim()
    .slice(0, 128);

const executeTransitionRequest = async ({
  req,
  id,
  toStatus,
  note,
  linkedTransferId,
  idempotencyKey
}) => {
  await connectDB();
  const current = await AidRequest.findOne({ _id: { $eq: String(id) } }).lean();
  if (!current) return { status: 404, body: { error: 'Aid request not found.' } };

  const replayed = findReplayEvent(current, idempotencyKey);
  if (replayed) {
    return {
      status: 200,
      body: {
        idempotent: true,
        requestId: current._id,
        status: current.status,
        transition: replayed
      }
    };
  }

  const actorRole = String(req.user?.role || '').toUpperCase();
  const check = assertTransition(AID_REQUEST_WORKFLOW, current.status, toStatus, actorRole);
  if (!check.ok) {
    return {
      status: check.code === 'FORBIDDEN_ROLE' ? 403 : 409,
      body: { error: check.error, code: check.code }
    };
  }

  const updated = await applyAtomicTransition({
    id,
    current,
    toStatus,
    actorRole,
    note,
    idempotencyKey,
    linkedTransferId,
    user: req.user
  });
  if (!updated)
    return {
      status: 409,
      body: { error: 'Aid request state changed concurrently. Refresh and retry.' }
    };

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
  await notifyBeneficiaryStatus(updated, toStatus, note);
  return {
    status: 200,
    body: {
      requestId: updated._id,
      from: current.status,
      status: updated.status,
      statusChangedAt: updated.statusChangedAt
    }
  };
};

router.post(
  '/api/admin/disbursements/requests/:id/transition',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  authorizeTransitionActor,
  validateBody(aidTransitionSchema),
  async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!mongoose.Types.ObjectId.isValid(id))
      return res.status(400).json({ error: 'Invalid aid request ID.' });

    try {
      const result = await executeTransitionRequest({
        req,
        id,
        ...req.validatedBody,
        idempotencyKey: extractTransitionKey(req)
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      logger.error({ err: error?.message || error }, 'Aid request transition error');
      return res.status(500).json({ error: 'Failed to transition aid request.' });
    }
  }
);

export default router;
