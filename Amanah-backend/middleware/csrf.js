import crypto from 'crypto';
import { getSecureCookieOptions } from '../config/env.js';
import { safeCompare } from '../utils/security.js';

export const CSRF_COOKIE_NAME = 'csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';
const CSRF_TOKEN_REGEX = /^[a-f0-9]{64}$/i;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const getCsrfCookieOptions = (maxAge = 3600000) => ({
  ...getSecureCookieOptions(maxAge),
  // Double-submit cookie must be readable by trusted first-party JS so it can be echoed in X-CSRF-Token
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

export const createCsrfProtection = ({ isAllowedOrigin }) => (req, res, next) => {
  if (!STATE_CHANGING_METHODS.has(req.method)) return next();
  if (req.path.startsWith('/api/webhooks/') || req.path.startsWith('/api/jobs/')) return next();

  const hasSessionCookie = Boolean(req.cookies?.token || req.cookies?.stepUpToken);
  if (!hasSessionCookie) return next();

  // Layer 1: Origin / Referer / Fetch-Metadata validation
  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  let candidateOrigin = originHeader;
  if (!candidateOrigin && refererHeader) {
    try {
      candidateOrigin = new URL(refererHeader).origin;
    } catch {
      candidateOrigin = '';
    }
  }
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();

  if (secFetchSite === 'cross-site' && !isAllowedOrigin(candidateOrigin)) {
    return res.status(403).json({ error: 'CSRF validation failed.' });
  }
  if (!candidateOrigin || !isAllowedOrigin(candidateOrigin)) {
    return res.status(403).json({ error: 'CSRF validation failed.' });
  }

  // Layer 2: Double-submit cookie === X-CSRF-Token header (constant-time compare)
  const cookieToken = String(req.cookies?.[CSRF_COOKIE_NAME] || '').trim();
  const headerToken = String(req.headers[CSRF_HEADER_NAME] || '').trim();
  if (
    !cookieToken ||
    !headerToken ||
    !CSRF_TOKEN_REGEX.test(cookieToken) ||
    !CSRF_TOKEN_REGEX.test(headerToken) ||
    !safeCompare(cookieToken, headerToken)
  ) {
    return res.status(403).json({ error: 'CSRF token mismatch.' });
  }

  return next();
};
