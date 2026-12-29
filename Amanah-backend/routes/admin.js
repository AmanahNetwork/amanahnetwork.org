import express from 'express';
import jwt from 'jsonwebtoken';
import {
  approveAgentSchema,
  enrollAgentSchema,
  ledgerQuerySchema,
  sendLedgerEmailSchema,
  verifyVaultSchema
} from '../config/schemas.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import adminAuth, {
  enforceAdminIpAllowlist,
  requireRole,
  requireVaultStepUp
} from '../middleware/adminAuth.js';
import {
  adminEdgeLimiter,
  adminReadLimiter,
  apiLimiter,
  authLimiter,
  ledgerEmailLimiter,
  verifyVaultLimiter
} from '../middleware/rateLimiters.js';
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

/** @param {HttpRequest} req */
const extractOptionalToken = (req) => {
  if (req.cookies?.token) return req.cookies.token;
  const authHeader = req.headers.authorization;
  return typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : '';
};

/** @param {string | import('jsonwebtoken').JwtPayload} decoded */
const buildOptionalUser = (decoded) => {
  if (!decoded || typeof decoded !== 'object' || !decoded.id) return null;
  return {
    _id: decoded.id,
    role: typeof decoded.role === 'string' ? decoded.role : undefined,
    email: typeof decoded.email === 'string' ? decoded.email : undefined
  };
};

/** @type {RequestHandler} */
const attachOptionalSessionUser = (req, _res, next) => {
  const jwtSecret = process.env.JWT_SECRET;
  const token = jwtSecret ? extractOptionalToken(req) : '';
  if (!jwtSecret || !token) return next();

  try {
    const user = buildOptionalUser(jwt.verify(token, jwtSecret));
    if (user) req.user = user;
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
  validateBody(enrollAgentSchema),
  enrollAgent
);

router.post(
  '/api/admin/approve-agent',
  apiLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  validateBody(approveAgentSchema),
  approveAgent
);

router.post(
  '/api/admin/verify-vault',
  verifyVaultLimiter,
  enforceAdminIpAllowlist,
  attachOptionalSessionUser,
  validateBody(verifyVaultSchema),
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
  adminEdgeLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  adminReadLimiter,
  requireRole('ADMIN'),
  requireVaultStepUp,
  getReserve
);

router.get(
  '/api/admin/ledger',
  adminEdgeLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  adminReadLimiter,
  requireRole('ADMIN'),
  requireVaultStepUp,
  validateQuery(ledgerQuerySchema),
  getLedger
);

router.post(
  '/api/admin/send-ledger-email',
  ledgerEmailLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  requireRole('ADMIN'),
  requireVaultStepUp,
  validateBody(sendLedgerEmailSchema),
  sendLedgerEmail
);

router.get(
  ['/api/donations', '/api/admin/donations'],
  adminEdgeLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  adminReadLimiter,
  requireRole('ADMIN'),
  requireVaultStepUp,
  getDonations
);

router.get(
  '/api/admin/analytics',
  adminEdgeLimiter,
  enforceAdminIpAllowlist,
  adminAuth,
  adminReadLimiter,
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
