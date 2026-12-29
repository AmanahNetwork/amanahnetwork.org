import express from 'express';
import mongoose from 'mongoose';
import AidRequest from '../models/AidRequest.js';
import { connectDB } from '../config/db.js';
import { aidRequestSchema, aidTransitionSchema } from '../config/schemas.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress } from '../utils/security.js';
import { botProtection } from '../middleware/security.js';
import {
  adminEdgeLimiter,
  adminReadLimiter,
  apiLimiter,
  contactLimiter
} from '../middleware/rateLimiters.js';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
import { AID_REQUEST_WORKFLOW } from '../services/stateMachine.js';
import {
  executeTransitionRequest,
  extractTransitionKey,
  parsePagination
} from './disbursementHelpers.js';
import logger from '../utils/logger.js';

const router = express.Router();

/** @type {RequestHandler} */
const authorizeTransitionActor = (req, res, next) => {
  if (req.user?.role === 'ADMIN') return requireVaultStepUp(req, res, next);
  if (req.user?.role === 'AGENT') return next();
  return res.status(403).json({ error: 'Insufficient role for workflow transition.' });
};

router.post(
  '/api/disbursements/request',
  contactLimiter,
  botProtection,
  validateBody(aidRequestSchema),
  async (req, res) => {
    const { beneficiaryEmail, projectTitle, amountRequested, justificationQuery } =
      /** @type {{
        beneficiaryEmail: string,
        projectTitle: string,
        amountRequested: number,
        justificationQuery: string
      }} */ (req.validatedBody);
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
      logger.error(
        { err: error instanceof Error ? error.message : error },
        'Aid request creation error'
      );
      return res.status(500).json({ error: 'Failed to submit allocation request.' });
    }
  }
);

router.get(
  '/api/admin/disbursements/requests',
  adminEdgeLimiter,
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
      logger.error(
        { err: error instanceof Error ? error.message : error },
        'Aid request listing error'
      );
      return res.status(500).json({ error: 'Failed to load aid requests.' });
    }
  }
);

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
      const body = /** @type {{ toStatus: string, note?: string, linkedTransferId?: string }} */ (
        req.validatedBody
      );
      const result = await executeTransitionRequest({
        req,
        id,
        toStatus: body.toStatus,
        note: body.note ?? '',
        linkedTransferId: body.linkedTransferId,
        idempotencyKey: extractTransitionKey(req)
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      logger.error(
        { err: error instanceof Error ? error.message : error },
        'Aid request transition error'
      );
      return res.status(500).json({ error: 'Failed to transition aid request.' });
    }
  }
);

export default router;
