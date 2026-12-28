import express from 'express';
import jwt from 'jsonwebtoken';
import { body } from 'express-validator';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
import { apiLimiter, authLimiter, ledgerEmailLimiter, verifyVaultLimiter } from '../middleware/rateLimiters.js';
import {
  approveAgent,
  checkAccess,
  enrollAgent,
  exportCustomerData,
  getAnalytics,
  getAuditChainHealth,
  getDonations,
  getLedger,
  getReserve,
  regenerateRecoveryCodes,
  sendLedgerEmail,
  verifyVault
} from '../controllers/adminController.js';

const router = express.Router();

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
  enrollAgent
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
  approveAgent
);

router.post(
  '/api/admin/verify-vault',
  verifyVaultLimiter,
  enforceAdminIpAllowlist,
  attachOptionalSessionUser,
  verifyVault
);

router.post(
  '/api/admin/mfa/recovery-codes/regenerate',
  authLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  regenerateRecoveryCodes
);

router.get('/api/admin/check-access', apiLimiter, enforceAdminIpAllowlist, adminAuth, checkAccess);

router.get(
  '/api/admin/reserve',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  getReserve
);

router.get(
  '/api/admin/ledger',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  getLedger
);

router.post(
  '/api/admin/send-ledger-email',
  ledgerEmailLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  sendLedgerEmail
);

router.get(
  '/api/donations',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  getDonations
);

router.get(
  '/api/admin/analytics',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  getAnalytics
);

router.get(
  '/api/admin/audit-chain/health',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  getAuditChainHealth
);

router.get(
  '/api/admin/export',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  exportCustomerData
);

export default router;
