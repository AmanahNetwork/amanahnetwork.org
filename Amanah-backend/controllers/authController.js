import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import { connectDB } from '../config/db.js';
import { getSecureCookieOptions } from '../config/env.js';
import { clearCsrfToken, issueCsrfToken } from '../middleware/csrf.js';
import { recordAudit } from '../utils/auditLogger.js';
import { validateEmailAddress } from '../utils/security.js';
import {
  clearLoginLock,
  getRemainingLockMinutes,
  handleFailedLogin
} from '../services/authPasswordService.js';
import logger from '../utils/logger.js';

export { forgotPassword, resetPassword, sendOtp, verifyOtp } from './authOtpController.js';

/**
 * @typedef {{
 *   _id: unknown,
 *   name?: string,
 *   email?: string,
 *   password?: string,
 *   isVerified?: boolean,
 *   lockUntil?: Date | string | null,
 *   tokenVersion?: number,
 *   failedLoginAttempts?: number,
 *   save: () => Promise<unknown>
 * }} LoginAgentDoc
 */

/** @param {Record<string, unknown>} [body] */
const parseLoginCredentials = (body = {}) => {
  const { email, password } = body;
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    return { ok: false, error: 'Email and password are required strings.' };
  }
  const emailCheck = validateEmailAddress(email);
  const cleanEmail = emailCheck.valid ? emailCheck.email : email.toLowerCase().trim();
  return { ok: true, cleanEmail, password };
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {LoginAgentDoc} agent
 */
const checkAgentLoginEligibility = async (req, res, agent) => {
  if (agent.lockUntil && new Date(agent.lockUntil).getTime() > Date.now()) {
    const mins = getRemainingLockMinutes(agent.lockUntil);
    await recordAudit({
      req,
      action: 'LOGIN_LOCKED',
      actorId: agent._id,
      actorEmail: agent.email,
      actorRole: 'AGENT',
      status: 'BLOCKED',
      details: { remainingMinutes: mins }
    });
    return res
      .status(429)
      .json({ error: `Account temporarily locked. Try again in ${mins} minute(s).` });
  }
  if (!agent.isVerified) {
    await recordAudit({
      req,
      action: 'LOGIN_FAILED',
      actorId: agent._id,
      actorEmail: agent.email,
      actorRole: 'AGENT',
      status: 'BLOCKED',
      details: { reason: 'Unverified agent account' }
    });
    return res.status(403).json({ error: 'Agent account is pending verification.' });
  }
  return null;
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {LoginAgentDoc} agent
 * @param {string} jwtSecret
 */
const completeAgentLogin = async (req, res, agent, jwtSecret) => {
  await clearLoginLock(agent);
  const token = jwt.sign(
    { id: agent._id, role: 'AGENT', tv: agent.tokenVersion ?? 0 },
    jwtSecret,
    { expiresIn: '1h' }
  );
  res.cookie('token', token, getSecureCookieOptions(3600000));
  const csrfToken = issueCsrfToken(req, res, { rotate: true });
  await recordAudit({
    req,
    action: 'AGENT_LOGIN',
    actorId: agent._id,
    actorEmail: agent.email,
    actorRole: 'AGENT',
    status: 'SUCCESS'
  });
  return res.status(200).json({
    message: 'Login Successful',
    csrfToken,
    user: { id: agent._id, name: agent.name, email: agent.email, role: 'AGENT' }
  });
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {LoginAgentDoc | null} agent
 * @param {string | undefined} cleanEmail
 */
const rejectInvalidLogin = async (req, res, agent, cleanEmail) => {
  if (agent) {
    await handleFailedLogin(agent);
    await recordAudit({
      req,
      action: 'LOGIN_FAILED',
      actorId: agent._id,
      actorEmail: cleanEmail,
      actorRole: 'AGENT',
      status: 'FAILED',
      details: {
        reason: 'Invalid password credentials',
        failedLoginAttempts: agent.failedLoginAttempts
      }
    });
  } else {
    await recordAudit({
      req,
      action: 'LOGIN_FAILED',
      actorEmail: cleanEmail,
      actorRole: 'AGENT',
      status: 'FAILED',
      details: { reason: 'Invalid credentials or unverified account' }
    });
  }
  return res.status(401).json({ error: 'Invalid credentials' });
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 */
export async function login(req, res) {
  try {
    await connectDB();
    const creds = parseLoginCredentials(req.body);
    if (!creds.ok) return res.status(400).json({ error: creds.error });

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });
    }

    const agent = await AuthorizedAgent.findOne({ email: creds.cleanEmail }).select('+password');
    if (!agent) return rejectInvalidLogin(req, res, null, creds.cleanEmail);

    const blocked = await checkAgentLoginEligibility(req, res, agent);
    if (blocked) return blocked;

    if (agent.password && (await bcrypt.compare(String(creds.password), agent.password))) {
      return completeAgentLogin(req, res, agent, jwtSecret);
    }
    return rejectInvalidLogin(req, res, agent, creds.cleanEmail);
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? error.message : error },
      'Login endpoint error'
    );
    return res.status(500).json({ error: 'Internal Server Error during authentication.' });
  }
}

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 */
export async function logout(req, res) {
  const { maxAge: _maxAge, ...clearOptions } = getSecureCookieOptions(0);
  const rawToken = req.cookies?.token;

  if (rawToken && process.env.JWT_SECRET) {
    try {
      await connectDB();
      const decoded = jwt.verify(rawToken, process.env.JWT_SECRET);
      if (decoded && typeof decoded !== 'string' && decoded.id) {
        if (/^[0-9a-fA-F]{24}$/.test(String(decoded.id))) {
          await AuthorizedAgent.findByIdAndUpdate(decoded.id, { $inc: { tokenVersion: 1 } });
        }
        await recordAudit({
          req,
          action: 'LOGOUT',
          actorId: decoded.id,
          actorRole: typeof decoded.role === 'string' ? decoded.role : undefined,
          status: 'SUCCESS'
        });
      }
    } catch {
      // Ignore expired/invalid token during logout; still clear cookies
    }
  } else {
    await recordAudit({ req, action: 'LOGOUT', status: 'SUCCESS' });
  }

  res.clearCookie('token', clearOptions);
  res.clearCookie('stepUpToken', clearOptions);
  clearCsrfToken(res);
  return res.status(200).json({ message: 'Logged out successfully' });
}
