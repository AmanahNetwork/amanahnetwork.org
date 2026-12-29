import express from 'express';
import adminAuth, { requirePermission } from '../middleware/adminAuth.js';
import { apiLimiter, transferIpLimiter, transferUserLimiter } from '../middleware/rateLimiters.js';
import { transferRequestSchema } from '../config/schemas.js';
import { validateBody } from '../middleware/validate.js';
import { connectDB } from '../config/db.js';
import { validateEmailAddress } from '../utils/security.js';
import { executeAidTransfer } from '../services/transferService.js';

/** @param {HttpRequest} req */
const resolveIdempotencyKey = (req) =>
  String(req.headers['idempotency-key'] || req.validatedBody?.idempotencyKey || '').trim();

/** @param {string} key */
const isValidIdempotencyKey = (key) => key.length >= 8 && key.length <= 128;

/** @param {string} secretTransferPath */
export function createTransferRouter(secretTransferPath) {
  if (
    !secretTransferPath ||
    typeof secretTransferPath !== 'string' ||
    !secretTransferPath.startsWith('/')
  ) {
    throw new Error('Invalid secretTransferPath provided to createTransferRouter');
  }

  const router = express.Router();

  router.get(
    secretTransferPath,
    apiLimiter,
    adminAuth,
    requirePermission('TRANSFER'),
    (_req, res) => {
      res
        .status(200)
        .json({ message: 'Aid transfer gate operational. Use POST to execute fund transfers.' });
    }
  );

  router.post(
    secretTransferPath,
    transferIpLimiter,
    adminAuth,
    requirePermission('TRANSFER'),
    transferUserLimiter,
    validateBody(transferRequestSchema),
    async (req, res) => {
      const idempotencyKey = resolveIdempotencyKey(req);
      if (!isValidIdempotencyKey(idempotencyKey)) {
        return res.status(400).json({
          error: 'A valid Idempotency-Key header (8-128 characters) is required.'
        });
      }

      const { email, transferData } =
        /** @type {{ email?: string, transferData: { orgName: string, amount: number, accountNumber: string, ifscCode: string, address?: string, ciaNumber?: string, email?: string } }} */ (
          req.validatedBody
        );
      if (transferData.email) {
        const recipientCheck = validateEmailAddress(transferData.email);
        if (!recipientCheck.valid) return res.status(400).json({ error: recipientCheck.error });
      }

      await connectDB();
      const result = await executeAidTransfer({ req, email, transferData, idempotencyKey });
      return res.status(result.status).json(result.body);
    }
  );

  return router;
}
