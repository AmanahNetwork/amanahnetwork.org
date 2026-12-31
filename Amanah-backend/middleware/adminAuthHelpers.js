import jwt from 'jsonwebtoken';
import { getOrgConfig } from '../config/orgConfig.js';

/**
 * @typedef {import('./adminAuth.js').AppJwtPayload} AppJwtPayload
 * @typedef {import('./adminAuth.js').AgentRecord} AgentRecord
 */

/** @param {HttpRequest} req */
export const extractClientIp = (req) => String(req.ip || req.socket?.remoteAddress || '').trim();

/** @param {HttpRequest} req */
export const extractBearerOrCookieToken = (req) => {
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
export const verifyStepUpCookie = (req, jwtSecret, expectedSubjectId) => {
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
export const checkAgentStatus = (agent, decoded, deniedMessage) => {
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
export const resolveStepUpExp = (stepUpCookie, decoded) => {
  if (typeof stepUpCookie?.exp === 'number') return stepUpCookie.exp;
  return typeof decoded.stepUpExp === 'number' ? decoded.stepUpExp : 0;
};

/**
 * @param {AgentRecord | null | undefined} agent
 * @param {string} systemAdminId
 * @returns {AuthPrincipal}
 */
export const buildAdminUser = (agent, systemAdminId) => {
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
