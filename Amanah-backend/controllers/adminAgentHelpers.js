import jwt from 'jsonwebtoken';
import { getSecureCookieOptions } from '../config/env.js';
import { validateEmailAddress } from '../utils/security.js';
import logger from '../utils/logger.js';

export const VAULT_STEP_UP_MS = 10 * 60 * 1000;
const PASSWORD_POLICY = /^(?=.*[A-Z])(?=.*[@$!%*?&#^()_+\-=[\]{};':"\\|,.<>/?]).{12,}$/;
const PASSWORD_ERROR =
  'Password must be at least 12 characters long, contain at least 1 uppercase letter (A-Z), and 1 special character (e.g. @, #, !).';

/** @param {unknown} rawEmail */
export const normalizeEmail = (rawEmail) => {
  if (typeof rawEmail !== 'string') return '';
  const emailCheck = validateEmailAddress(rawEmail.trim());
  return emailCheck?.valid && emailCheck.email
    ? String(emailCheck.email).trim().toLowerCase()
    : rawEmail.trim().toLowerCase();
};

/** @param {HttpResponse} res @param {unknown} adminId @param {string} method @param {number} [tokenVersion] */
export const mintVaultCookies = (res, adminId, method, tokenVersion = 0) => {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    return { ok: false, status: 500, error: 'Server Configuration Error: JWT_SECRET missing' };
  }
  const subjectId = String(adminId);
  const stepUpExp = Math.floor((Date.now() + VAULT_STEP_UP_MS) / 1000);
  const token = jwt.sign(
    { id: subjectId, role: 'ADMIN', vaultUnlocked: true, authMethod: method, stepUpExp, tv: tokenVersion },
    jwtSecret,
    { expiresIn: '1h' }
  );
  const stepUpToken = jwt.sign(
    { sub: subjectId, purpose: 'vault_step_up', authMethod: method },
    jwtSecret,
    { expiresIn: '10m' }
  );
  res.cookie('token', token, getSecureCookieOptions(3600000));
  res.cookie('stepUpToken', stepUpToken, getSecureCookieOptions(VAULT_STEP_UP_MS));
  return { ok: true, stepUpExp };
};

/** @param {Record<string, unknown>} [body] */
export const validateEnrollmentInput = (body = {}) => {
  const { name, email, password, kyc } = body;
  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) return { ok: false, error: emailCheck.error };
  if (typeof password !== 'string' || !PASSWORD_POLICY.test(password)) {
    return { ok: false, error: PASSWORD_ERROR };
  }
  return {
    ok: true,
    name: String(name).trim(),
    cleanEmail: normalizeEmail(emailCheck.email),
    password,
    kyc: kyc && typeof kyc === 'object' ? kyc : {}
  };
};

/** @param {HttpResponse} res @param {unknown} error */
export const handleEnrollmentError = (res, error) => {
  const errObj =
    error && typeof error === 'object'
      ? /** @type {{ message?: unknown; code?: unknown }} */ (error)
      : null;
  logger.error({ err: errObj?.message || error }, 'Agent enrollment error');
  if (errObj?.code === 11000) {
    return res.status(409).json({ error: 'Enrollment failed. Email already exists in the system.' });
  }
  return res.status(400).json({ error: 'Enrollment failed.' });
};
