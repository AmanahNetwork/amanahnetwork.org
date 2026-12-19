import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../models/User.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import { getSystemAdminId } from '../config/env.js';

const safeCompare = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const extractClientIp = (req) => {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return String(req.ip || req.socket?.remoteAddress || '').trim();
};

const verifyStepUpCookie = (req, jwtSecret, expectedSubjectId) => {
  const stepUpToken = req.cookies?.stepUpToken;
  if (!stepUpToken || !jwtSecret) return null;
  try {
    const claims = jwt.verify(stepUpToken, jwtSecret);
    if (claims?.purpose !== 'vault_step_up') return null;
    if (expectedSubjectId && String(claims.sub) !== String(expectedSubjectId)) return null;
    return claims;
  } catch {
    return null;
  }
};

export const enforceAdminIpAllowlist = (req, res, next) => {
  const allowlist = (process.env.ADMIN_ALLOWED_IPS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!allowlist.length) return next();

  const clientIp = extractClientIp(req);
  if (!allowlist.includes(clientIp)) {
    return res.status(403).json({ error: 'Admin access blocked from this IP.' });
  }
  return next();
};

export const adminAuth = async (req, res, next) => {
  const jwtSecret = process.env.JWT_SECRET;
  const systemAdminId = getSystemAdminId();

  // Optional static governance key path (keep disabled/deprecated in favor of DB admin + step-up MFA)
  const useSecretKey = (
    req.headers['x-governance-key'] ||
    req.headers['x-admin-key'] ||
    ''
  ).trim();
  const adminKey = (process.env.ADMIN_KEY || '').trim();

  if (adminKey && useSecretKey && safeCompare(useSecretKey, adminKey)) {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_STATIC_ADMIN_KEY !== 'true') {
      return res.status(403).json({ error: 'Static governance key authentication is disabled.' });
    }
    const allowlist = (process.env.ADMIN_ALLOWED_IPS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowlist.length && !allowlist.includes(extractClientIp(req))) {
      return res.status(403).json({ error: 'Admin access blocked from this IP.' });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    req.user = {
      _id: systemAdminId,
      role: 'ADMIN',
      email: (process.env.GOVERNANCE_EMAIL || 'governance@amanahnetwork.org').trim(),
      vaultUnlocked: true
    };
    req.authClaims = {
      sub: String(systemAdminId),
      role: 'ADMIN',
      vaultUnlocked: true,
      authMethod: 'static_key',
      stepUpExp: nowSec + 600
    };
    return next();
  }

  let token = req.cookies?.token;
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
  }
  if (!token) {
    return res.status(401).json({ error: 'Access Denied. Authentication token required.' });
  }

  try {
    if (!jwtSecret) {
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });
    }

    const decoded = jwt.verify(token, jwtSecret);
    const nowSec = Math.floor(Date.now() / 1000);

    if (decoded.vaultUnlocked && decoded.role === 'ADMIN' && decoded.id) {
      const subjectId = String(decoded.id);
      const stepUpCookie = verifyStepUpCookie(req, jwtSecret, subjectId);
      const stepUpExp =
        typeof stepUpCookie?.exp === 'number'
          ? stepUpCookie.exp
          : typeof decoded.stepUpExp === 'number'
            ? decoded.stepUpExp
            : 0;

      const isSystemAdmin = subjectId === String(systemAdminId);
      const agent = !isSystemAdmin
        ? await AuthorizedAgent.findById(subjectId).select('-password').lean()
        : null;

      if (!isSystemAdmin && (!agent || !agent.isVerified)) {
        return res.status(403).json({ error: 'Access Denied. Verified admin or agent account required.' });
      }
      if (agent?.lockUntil && new Date(agent.lockUntil).getTime() > Date.now()) {
        return res.status(423).json({ error: 'Agent account is temporarily locked.' });
      }
      if (
        agent &&
        typeof decoded.tv === 'number' &&
        typeof agent.tokenVersion === 'number' &&
        decoded.tv !== agent.tokenVersion
      ) {
        return res.status(401).json({ error: 'Session has been revoked.' });
      }

      req.user = agent
        ? {
          _id: agent._id,
          name: agent.name,
          email: agent.email,
          role: 'ADMIN',
          permissions: agent.permissions || [],
          vaultUnlocked: true
        }
        : {
          _id: systemAdminId,
          role: 'ADMIN',
          email: (process.env.GOVERNANCE_EMAIL || 'governance@amanahnetwork.org').trim(),
          vaultUnlocked: true
        };
      req.authClaims = {
        ...decoded,
        sub: subjectId,
        role: 'ADMIN',
        vaultUnlocked: true,
        authMethod: decoded.authMethod || stepUpCookie?.authMethod || 'unknown',
        stepUpVerified: Boolean(stepUpCookie),
        stepUpExp
      };
      return next();
    }

    if (decoded.role === 'AGENT') {
      const agent = await AuthorizedAgent.findById(decoded.id).select('-password');
      if (!agent || !agent.isVerified) {
        return res.status(403).json({ error: 'Access Denied. Verified agent account required.' });
      }
      if (agent.lockUntil && new Date(agent.lockUntil).getTime() > Date.now()) {
        return res.status(423).json({ error: 'Agent account is temporarily locked.' });
      }
      if (typeof decoded.tv === 'number' && typeof agent.tokenVersion === 'number' && decoded.tv !== agent.tokenVersion) {
        return res.status(401).json({ error: 'Session has been revoked.' });
      }
      req.user = {
        _id: agent._id,
        name: agent.name,
        email: agent.email,
        role: 'AGENT',
        permissions: agent.permissions || []
      };
      req.authClaims = {
        ...decoded,
        sub: String(agent._id),
        role: 'AGENT'
      };
      return next();
    }

    const user = await User.findById(decoded.id).select('-verificationToken -password');
    if (user && user.isVerified) {
      if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
        return res.status(423).json({ error: 'Account is temporarily locked.' });
      }
      if (typeof decoded.tv === 'number' && typeof user.tokenVersion === 'number' && decoded.tv !== user.tokenVersion) {
        return res.status(401).json({ error: 'Session has been revoked.' });
      }
      if (user.role === 'ADMIN') {
        const stepUpCookie = verifyStepUpCookie(req, jwtSecret, user._id);
        req.user = user;
        req.authClaims = {
          ...decoded,
          sub: String(user._id),
          role: 'ADMIN',
          authMethod: decoded.authMethod || stepUpCookie?.authMethod || 'unknown',
          stepUpVerified: Boolean(stepUpCookie),
          stepUpExp: typeof stepUpCookie?.exp === 'number' ? stepUpCookie.exp : decoded.stepUpExp
        };
        return next();
      }
      return res.status(403).json({ error: 'Access Denied. Administrator role required.' });
    }

    return res.status(403).json({ error: 'Access Denied. Insufficient permissions.' });
  } catch (err) {
    console.error('Auth Middleware JWT Verification Error:', err.message);
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
};

export const requireVaultStepUp = (req, res, next) => {
  const auth = req.authClaims;
  if (!auth || auth.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Administrator role required.' });
  }

  const jwtSecret = process.env.JWT_SECRET;
  const stepUpCookie = verifyStepUpCookie(req, jwtSecret, auth.sub || req.user?._id);
  if (!stepUpCookie) {
    return res.status(428).json({ error: 'Step-up MFA verification required.' });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const effectiveExp = typeof stepUpCookie.exp === 'number' ? stepUpCookie.exp : auth.stepUpExp;
  if (!effectiveExp || effectiveExp <= nowSec) {
    return res.status(428).json({ error: 'Step-up MFA verification expired.' });
  }

  const method = auth.authMethod || stepUpCookie.authMethod;
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.ALLOW_STATIC_ADMIN_KEY !== 'true' &&
    method === 'static_key'
  ) {
    return res.status(403).json({ error: 'Static vault key session is not permitted.' });
  }

  return next();
};

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Access Denied. Insufficient role privileges.' });
  }
  return next();
};

export const requirePermission = (permission) => (req, res, next) => {
  if (req.user?.role === 'ADMIN') return next();
  const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (!perms.includes(permission)) {
    return res.status(403).json({ error: `Access Denied. Missing ${permission} permission.` });
  }
  return next();
};

export default adminAuth;