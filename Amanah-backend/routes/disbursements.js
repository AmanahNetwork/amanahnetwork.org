import express from 'express';
import AidRequest from '../models/AidRequest.js';
import { connectDB } from '../config/db.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress } from '../utils/security.js';
import { botProtection } from '../middleware/security.js';
import { contactLimiter } from '../middleware/rateLimiters.js';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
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
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  async (req, res) => {
    try {
      await connectDB();
      const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
      const status = typeof req.query?.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const filter = ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'].includes(status)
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

export default router;
