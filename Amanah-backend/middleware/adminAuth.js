import jwt from 'jsonwebtoken';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import { connectDB } from '../config/db.js';
import { getSystemAdminId } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import logger from '../utils/logger.js';

const extractClientIp = (req) => String(req.ip || req.socket?.remoteAddress || '').trim();

const extractBearerOrCookieToken = (req) => {
  if (req.cookies?.token) return req.cookies.token;
  if (req.headers.authorization?.startsWith('Bearer '))
    return req.headers.authorization.split(' ')[1];
  return '';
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

const checkAgentStatus = (agent, decoded, deniedMessage) => {
  if (!agent || !agent.isVerified) return { status: 403, error: deniedMessage };
  if (agent.lockUntil && new Date(agent.lockUntil).getTime() > Date.now()) {
    return { status: 423, error: 'Agent account is temporarily locked.' };
  }
  if (
    typeof decoded.tv === 'number' &&
    typeof agent.tokenVersion === 'number' &&
    decoded.tv !== agent.tokenVersion
  ) {
    return { status: 401, error: 'Session has been revoked.' };
  }
  return null;
};

const resolveStepUpExp = (stepUpCookie, decoded) => {
  if (typeof stepUpCookie?.exp === 'number') return stepUpCookie.exp;
  return typeof decoded.stepUpExp === 'number' ? decoded.stepUpExp : 0;
};

const buildAdminUser = (agent, systemAdminId) => {
  if (agent) {
    return {
      _id: agent._id,
      name: agent.name,
      email: agent.email,
      role: 'ADMIN',
      permissions: agent.permissions || [],
      vaultUnlocked: true
    };
  }
  const email = (
    process.env.GOVERNANCE_EMAIL ||
    getOrgConfig().governanceEmail ||
    'governance@example.invalid'
  ).trim();
  return { _id: systemAdminId, role: 'ADMIN', email, vaultUnlocked: true };
};

const authorizeAdminToken = async (req, res, next, { decoded, jwtSecret, systemAdminId }) => {
  const subjectId = String(decoded.id);
  const stepUpCookie = verifyStepUpCookie(req, jwtSecret, subjectId);
  const isSystemAdmin = subjectId === String(systemAdminId);
  const agent = isSystemAdmin
    ? null
    : await AuthorizedAgent.findById(subjectId).select('-password').lean();
  if (!isSystemAdmin) {
    const failure = checkAgentStatus(
      agent,
      decoded,
      'Access Denied. Verified admin or agent account required.'
    );
    if (failure) return res.status(failure.status).json({ error: failure.error });
  }
  req.user = buildAdminUser(agent, systemAdminId);
  req.authClaims = {
    ...decoded,
    sub: subjectId,
    role: 'ADMIN',
    vaultUnlocked: true,
    authMethod: decoded.authMethod || stepUpCookie?.authMethod || 'unknown',
    stepUpVerified: Boolean(stepUpCookie),
    stepUpExp: resolveStepUpExp(stepUpCookie, decoded)
  };
  return next();
};

const authorizeAgentToken = async (req, res, next, decoded) => {
  const agent = await AuthorizedAgent.findById(decoded.id).select('-password');
  const failure = checkAgentStatus(
    agent,
    decoded,
    'Access Denied. Verified agent account required.'
  );
  if (failure) return res.status(failure.status).json({ error: failure.error });
  req.user = {
    _id: agent._id,
    name: agent.name,
    email: agent.email,
    role: 'AGENT',
    permissions: agent.permissions || []
  };
  req.authClaims = { ...decoded, sub: String(agent._id), role: 'AGENT' };
  return next();
};

export const enforceAdminIpAllowlist = (req, res, next) => {
  const allowlist = (process.env.ADMIN_ALLOWED_IPS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!allowlist.length) return next();
  if (!allowlist.includes(extractClientIp(req))) {
    return res.status(403).json({ error: 'Admin access blocked from this IP.' });
  }
  return next();
};

export const adminAuth = async (req, res, next) => {
  const token = extractBearerOrCookieToken(req);
  if (!token)
    return res.status(401).json({ error: 'Access Denied. Authentication token required.' });
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret)
    return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });

  try {
    const decoded = jwt.verify(token, jwtSecret);
    await connectDB();
    if (decoded.vaultUnlocked && decoded.role === 'ADMIN' && decoded.id) {
      return authorizeAdminToken(req, res, next, {
        decoded,
        jwtSecret,
        systemAdminId: getSystemAdminId()
      });
    }
    if (decoded.role === 'AGENT') {
      return authorizeAgentToken(req, res, next, decoded);
    }
    return res.status(403).json({ error: 'Access Denied. Insufficient permissions.' });
  } catch (err) {
    logger.error({ err: err.message }, 'Auth middleware JWT verification error');
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
};

export const requireVaultStepUp = (req, res, next) => {
  const auth = req.authClaims;
  if (!auth || auth.role !== 'ADMIN')
    return res.status(403).json({ error: 'Administrator role required.' });

  const stepUpCookie = verifyStepUpCookie(req, process.env.JWT_SECRET, auth.sub || req.user?._id);
  if (!stepUpCookie) return res.status(428).json({ error: 'Step-up MFA verification required.' });

  const effectiveExp = resolveStepUpExp(stepUpCookie, auth);
  if (!effectiveExp || effectiveExp <= Math.floor(Date.now() / 1000)) {
    return res.status(428).json({ error: 'Step-up MFA verification expired.' });
  }
  const method = auth.authMethod || stepUpCookie.authMethod;
  if (process.env.NODE_ENV === 'production' && method === 'static_key') {
    return res.status(403).json({ error: 'Static vault key session is not permitted.' });
  }
  return next();
};

export const requireRole =
  (...roles) =>
  (req, res, next) => {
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
