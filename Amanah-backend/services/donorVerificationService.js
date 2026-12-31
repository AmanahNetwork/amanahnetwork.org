import crypto from 'crypto';
import OtpVerification from '../models/OtpVerification.js';
import { safeCompare } from '../utils/security.js';

const TOKEN_TTL_MS = 10 * 60 * 1000;
const TOKEN_PREFIX = 'donor-token:';
const TOKEN_PURPOSE = 'donation_email_verified';
const NON_PROD_DEV_SECRET = 'dev-only-donor-token-secret-not-for-prod';

const getSigningSecret = () => {
  const raw = (process.env.OTP_SECRET || process.env.JWT_SECRET || '').trim();
  if (raw) return raw;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('OTP_SECRET or JWT_SECRET is required in production.');
  }
  return NON_PROD_DEV_SECRET;
};

/** @param {string} data */
const signPayload = (data) =>
  crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');

/** @param {string} jti */
const hashJti = (jti) => crypto.createHash('sha256').update(jti).digest('hex');

// Fail closed in production: require the verified donor email token unless explicitly rolled back with 'false'.
export const isDonorTokenRequired = () => {
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';
  if (isProd) return process.env.REQUIRE_VERIFIED_DONOR_TOKEN !== 'false';
  return process.env.REQUIRE_VERIFIED_DONOR_TOKEN === 'true';
};

/**
 * Issues a single-use, 10-minute, email-scoped verification token after OTP check.
 * @param {string} email
 */
export const issueDonorVerificationToken = async (email) => {
  const cleanEmail = String(email || '')
    .trim()
    .toLowerCase();
  const jti = crypto.randomUUID();
  const exp = Date.now() + TOKEN_TTL_MS;
  const payloadB64 = Buffer.from(
    JSON.stringify({ email: cleanEmail, jti, purpose: TOKEN_PURPOSE, exp }),
    'utf8'
  ).toString('base64url');
  const sig = signPayload(payloadB64);

  await OtpVerification.create({
    email: `${TOKEN_PREFIX}${jti}`,
    otpHash: hashJti(jti),
    verified: true,
    attempts: 0,
    lastSentAt: new Date(),
    expiresAt: new Date(exp)
  });

  return { token: `${payloadB64}.${sig}`, expiresInSeconds: Math.floor(TOKEN_TTL_MS / 1000) };
};

/** @param {unknown} decoded */
const extractValidClaims = (decoded) => {
  if (!decoded || typeof decoded !== 'object') return null;
  const obj = /** @type {Record<string, unknown>} */ (decoded);
  if (obj.purpose !== TOKEN_PURPOSE) return null;
  if (typeof obj.email !== 'string' || typeof obj.jti !== 'string') return null;
  if (typeof obj.exp !== 'number' || obj.exp <= Date.now()) return null;
  return { email: obj.email.trim().toLowerCase(), jti: obj.jti };
};

/** @param {unknown} rawToken */
const parseAndVerifySignedToken = (rawToken) => {
  if (typeof rawToken !== 'string') return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payloadB64, sig] = parts;
  if (!safeCompare(signPayload(payloadB64), sig)) return null;
  try {
    return extractValidClaims(JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
};

/**
 * Verifies and atomically consumes a single-use donor email verification token.
 * @param {unknown} rawToken
 * @param {string} expectedEmail
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
export const consumeDonorVerificationToken = async (rawToken, expectedEmail) => {
  const verified = parseAndVerifySignedToken(rawToken);
  if (!verified) {
    return { ok: false, error: 'Invalid or expired donor email verification token.' };
  }
  const cleanExpected = String(expectedEmail || '')
    .trim()
    .toLowerCase();
  if (verified.email !== cleanExpected) {
    return { ok: false, error: 'Verification token does not match donor email.' };
  }

  const deleted = await OtpVerification.findOneAndDelete({
    email: `${TOKEN_PREFIX}${verified.jti}`,
    otpHash: hashJti(verified.jti),
    expiresAt: { $gt: new Date() }
  });
  if (!deleted) {
    return { ok: false, error: 'Donor email verification token was already used or expired.' };
  }
  return { ok: true };
};
