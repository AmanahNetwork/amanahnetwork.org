import crypto from 'crypto';
import { getSecureCookieOptions } from '../config/env.js';
import { safeCompare } from '../utils/security.js';

export const CSRF_COOKIE_NAME = 'csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';
const CSRF_TOKEN_REGEX = /^[a-f0-9]{64}$/i;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const getCsrfCookieOptions = (maxAge = 3600000) => ({
  ...getSecureCookieOptions(maxAge),
  httpOnly: false
});

export const generateCsrfToken = () => crypto.randomBytes(32).toString('hex');

export const issueCsrfToken = (req, res, { rotate = false } = {}) => {
  const existing = String(req?.cookies?.[CSRF_COOKIE_NAME] || '').trim();
  const token = !rotate && CSRF_TOKEN_REGEX.test(existing) ? existing : generateCsrfToken();
  res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions(3600000));
  res.setHeader('X-CSRF-Token', token);
  return token;
};

export const clearCsrfToken = (res) => {
  const { maxAge: _maxAge, ...clearOptions } = getCsrfCookieOptions(0);
  res.clearCookie(CSRF_COOKIE_NAME, clearOptions);
};

const isExemptRequest = (req) => {
  if (!STATE_CHANGING_METHODS.has(req.method)) return true;
  if (req.path.startsWith('/api/webhooks/') || req.path.startsWith('/api/jobs/')) return true;
  return !req.cookies?.token && !req.cookies?.stepUpToken;
};

const extractCandidateOrigin = (req) => {
  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader) return originHeader;
  const refererHeader = String(req.headers.referer || '').trim();
  if (!refererHeader) return '';
  try {
    return new URL(refererHeader).origin;
  } catch {
    return '';
  }
};

const hasValidDoubleSubmitToken = (req) => {
  const cookieToken = String(req.cookies?.[CSRF_COOKIE_NAME] || '').trim();
  const headerToken = String(req.headers[CSRF_HEADER_NAME] || '').trim();
  if (!CSRF_TOKEN_REGEX.test(cookieToken) || !CSRF_TOKEN_REGEX.test(headerToken)) return false;
  return safeCompare(cookieToken, headerToken);
};

export const createCsrfProtection =
  ({ isAllowedOrigin }) =>
  (req, res, next) => {
    if (isExemptRequest(req)) return next();
    const candidateOrigin = extractCandidateOrigin(req);
    if (!candidateOrigin || !isAllowedOrigin(candidateOrigin)) {
      return res.status(403).json({ error: 'CSRF validation failed.' });
    }
    if (!hasValidDoubleSubmitToken(req)) {
      return res.status(403).json({ error: 'CSRF token mismatch.' });
    }
    return next();
  };
