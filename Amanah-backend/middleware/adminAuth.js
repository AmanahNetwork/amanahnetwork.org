import jwt from 'jsonwebtoken';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import { connectDB } from '../config/db.js';
import { getSystemAdminId } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import logger from '../utils/logger.js';

/**
 * @typedef {import('jsonwebtoken').JwtPayload & {
 *   id?: unknown;
 *   role?: string;
 *   purpose?: string;
 *   vaultUnlocked?: boolean;
 *   authMethod?: string;
 *   stepUpExp?: number;
 *   tv?: number;
 * }} AppJwtPayload
 *
 * @typedef {{
 *   _id?: unknown;
 *   name?: string;
 *   email?: string;
 *   isVerified?: boolean;
 *   lockUntil?: Date | string | number | null;
 *   tokenVersion?: number;
 *   permissions?: string[];
 * }} AgentRecord
 *
 * @typedef {HttpRequest & {
 *   authClaims?: AppJwtPayload & { stepUpVerified?: boolean };
 * }} AuthenticatedHttpRequest
 */

/** @param {HttpRequest} req */
const extractClientIp = (req) => String(req.ip || req.socket?.remoteAddress || '').trim();

/** @param {HttpRequest} req */
const extractBearerOrCookieToken = (req) => {
  if (req.cookies?.token) return req.cookies.token;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer '))
    return authHeader.split(' ')[1];
  return '';
};

/**
 * @param {HttpRequest} req
 * @param {string | undefined} jwtSecret
 * @param {unknown} expectedSubjectId
 * @returns {AppJwtPayload | null}
 */
const verifyStepUpCookie = (req, jwtSecret, expectedSubjectId) => {
  const stepUpToken = req.cookies?.stepUpToken;
  if (!stepUpToken || !jwtSecret) return null;
  try {
    const claims = jwt.verify(stepUpToken, jwtSecret);
    if (!claims || typeof claims === 'string') return null;
    if (claims.purpose !== 'vault_step_up') return null;
    if (expectedSubjectId && String(claims.sub) !== String(expectedSubjectId)) return null;
    return /** @type {AppJwtPayload} */ (claims);
  } catch {
    return null;
  }
};

/**
 * @param {AgentRecord | null | undefined} agent
 * @param {AppJwtPayload} decoded
 * @param {string} deniedMessage
 */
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

/**
 * @param {AppJwtPayload | null} stepUpCookie
 * @param {AppJwtPayload} decoded
 */
const resolveStepUpExp = (stepUpCookie, decoded) => {
  if (typeof stepUpCookie?.exp === 'number') return stepUpCookie.exp;
  return typeof decoded.stepUpExp === 'number' ? decoded.stepUpExp : 0;
};

/**
 * @param {AgentRecord | null | undefined} agent
 * @param {string} systemAdminId
 * @returns {AuthPrincipal}
 */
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

/**
 * @param {AuthenticatedHttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 * @param {{ decoded: AppJwtPayload; jwtSecret: string; systemAdminId: string }} ctx
 */
const authorizeAdminToken = async (req, res, next, { decoded, jwtSecret, systemAdminId }) => {
  const subjectId = String(decoded.id);
  const stepUpCookie = verifyStepUpCookie(req, jwtSecret, subjectId);
  const isSystemAdmin = subjectId === String(systemAdminId);
  const agent = isSystemAdmin
    ? null
    : /** @type {AgentRecord | null} */ (
        await AuthorizedAgent.findById(subjectId).select('-password').lean()
      );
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

/**
 * @param {AuthenticatedHttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 * @param {AppJwtPayload} decoded
 */
const authorizeAgentToken = async (req, res, next, decoded) => {
  const agent = /** @type {AgentRecord | null} */ (
    await AuthorizedAgent.findById(decoded.id).select('-password')
  );
  const failure = checkAgentStatus(
    agent,
    decoded,
    'Access Denied. Verified agent account required.'
  );
  if (failure) return res.status(failure.status).json({ error: failure.error });
  if (!agent) return res.status(403).json({ error: 'Access Denied. Verified agent account required.' });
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

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 */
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

/** @param {AppJwtPayload} decoded */
const isAdminVaultToken = (decoded) =>
  Boolean(decoded.vaultUnlocked && decoded.role === 'ADMIN' && decoded.id);

/**
 * @param {AppJwtPayload} auth
 * @param {AppJwtPayload} stepUpCookie
 */
const isStepUpExpired = (auth, stepUpCookie) => {
  const effectiveExp = resolveStepUpExp(stepUpCookie, auth);
  return !effectiveExp || effectiveExp <= Math.floor(Date.now() / 1000);
};

/**
 * @param {AppJwtPayload} auth
 * @param {AppJwtPayload} stepUpCookie
 */
const isStaticKeyBlocked = (auth, stepUpCookie) =>
  process.env.NODE_ENV === 'production' &&
  (auth.authMethod || stepUpCookie.authMethod) === 'static_key';

/**
 * @param {AuthenticatedHttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 */
const adminAuth = async (req, res, next) => {
  const token = extractBearerOrCookieToken(req);
  if (!token)
    return res.status(401).json({ error: 'Access Denied. Authentication token required.' });
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret)
    return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });

  try {
    const rawDecoded = jwt.verify(token, jwtSecret);
    if (!rawDecoded || typeof rawDecoded === 'string') {
      return res.status(401).json({ error: 'Invalid or expired session token.' });
    }
    const decoded = /** @type {AppJwtPayload} */ (rawDecoded);
    await connectDB();
    if (isAdminVaultToken(decoded)) {
      return authorizeAdminToken(req, res, next, {
        decoded,
        jwtSecret,
        systemAdminId: getSystemAdminId()
      });
    }
    if (decoded.role === 'AGENT') return authorizeAgentToken(req, res, next, decoded);
    return res.status(403).json({ error: 'Access Denied. Insufficient permissions.' });
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Auth middleware JWT verification error');
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
};

/** @param {AuthenticatedHttpRequest} req @param {HttpResponse} res @param {NextFunction} next */
export const requireVaultStepUp = (req, res, next) => {
  const auth = req.authClaims;
  if (!auth || auth.role !== 'ADMIN')
    return res.status(403).json({ error: 'Administrator role required.' });

  const stepUpCookie = verifyStepUpCookie(req, process.env.JWT_SECRET, auth.sub || req.user?._id);
  if (!stepUpCookie) return res.status(428).json({ error: 'Step-up MFA verification required.' });
  if (isStepUpExpired(auth, stepUpCookie))
    return res.status(428).json({ error: 'Step-up MFA verification expired.' });
  if (isStaticKeyBlocked(auth, stepUpCookie))
    return res.status(403).json({ error: 'Static vault key session is not permitted.' });
  return next();
};

/** @param {...string} roles @returns {RequestHandler} */
export const requireRole = (...roles) => (req, res, next) => {
    if (!req.user || !req.user.role || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access Denied. Insufficient role privileges.' });
    }
    return next();
  };

/** @param {string} permission @returns {RequestHandler} */
export const requirePermission = (permission) => (req, res, next) => {
  if (req.user?.role === 'ADMIN') return next();
  const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (!perms.includes(permission)) {
    return res.status(403).json({ error: `Access Denied. Missing ${permission} permission.` });
  }
  return next();
};

export default adminAuth;
