import express from 'express';
import { body, validationResult } from 'express-validator';
import adminAuth, { requirePermission } from '../middleware/adminAuth.js';
import { apiLimiter, transferIpLimiter, transferUserLimiter } from '../middleware/rateLimiters.js';
import { connectDB } from '../config/db.js';
import { validateEmailAddress } from '../utils/security.js';
import { executeAidTransfer } from '../services/transferService.js';

export function createTransferRouter(secretTransferPath) {
  if (!secretTransferPath || typeof secretTransferPath !== 'string' || !secretTransferPath.startsWith('/')) {
    throw new Error('Invalid secretTransferPath provided to createTransferRouter');
  }

  const router = express.Router();

  router.get(secretTransferPath, apiLimiter, adminAuth, requirePermission('TRANSFER'), (_req, res) => {
    res.status(200).json({ message: 'Aid transfer gate operational. Use POST to execute fund transfers.' });
  });

  router.post(
    secretTransferPath,
    transferIpLimiter,
    adminAuth,
    requirePermission('TRANSFER'),
    transferUserLimiter,
    [
      body('email').optional().isEmail().normalizeEmail(),
      body('transferData.email').optional().isEmail().normalizeEmail(),
      body('transferData.accountNumber').isLength({ min: 9, max: 18 }).isNumeric(),
      body('transferData.ifscCode').matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/).withMessage('Invalid IFSC code format.'),
      body('transferData.address').optional().trim().isLength({ max: 300 }),
      body('transferData.ciaNumber').optional().trim().isLength({ max: 64 }),
      body('transferData.orgName').trim().notEmpty().isLength({ max: 150 }).escape(),
      body('transferData.amount').isFloat({ gt: 0 }).toFloat()
    ],
    async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const rawKey = req.headers['idempotency-key'] || req.body?.idempotencyKey || '';
      const idempotencyKey = String(rawKey).trim();
      if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
        return res.status(400).json({
          error: 'A valid Idempotency-Key header (8-128 characters) is required.'
        });
      }

      const { email, transferData } = req.body || {};
      if (!transferData || typeof transferData !== 'object') {
        return res.status(400).json({ error: 'transferData payload is required.' });
      }
      if (transferData.email) {
        const recipientCheck = validateEmailAddress(transferData.email);
        if (!recipientCheck.valid) {
          return res.status(400).json({ error: recipientCheck.error });
        }
      }

      await connectDB();
      const result = await executeAidTransfer({ req, email, transferData, idempotencyKey });
      return res.status(result.status).json(result.body);
    }
  );

  return router;
}
