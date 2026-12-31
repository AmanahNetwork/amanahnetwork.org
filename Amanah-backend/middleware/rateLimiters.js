import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { createRedisRateLimitStore } from '../services/rateLimitStore.js';

/**
 * @param {HttpRequest} req
 * @param {string} [field]
 */
const extractNormalizedEmail = (req, field = 'email') => {
  const raw = req.body?.[field] ?? req.body?.email;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
};

/**
 * @param {{
 *   prefix: string;
 *   windowMs: number;
 *   max: number;
 *   message: { error: string };
 *   keyGenerator?: (req: HttpRequest) => string;
 *   skipSuccessfulRequests?: boolean;
 *   failurePolicy?: 'fail-closed' | 'local-fallback';
 *   tier?: 'redis' | 'l1-read';
 * }} options
 */
const createRedisLimiter = ({
  prefix,
  windowMs,
  max,
  message,
  keyGenerator,
  skipSuccessfulRequests = false,
  failurePolicy = 'local-fallback',
  tier = 'redis'
}) =>
  rateLimit({
    store: createRedisRateLimitStore(windowMs, { prefix, failurePolicy, tier }),
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator:
      keyGenerator ||
      ((/** @type {HttpRequest} */ req) => `${prefix}:${ipKeyGenerator(req.ip || '')}`),
    message
  });

const authIpLimiter = createRedisLimiter({
  prefix: 'auth_ip',
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  failurePolicy: 'local-fallback',
  message: { error: 'Too many authentication attempts. Please try again in 15 minutes.' }
});

const authEmailLimiter = createRedisLimiter({
  prefix: 'auth_email',
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  failurePolicy: 'local-fallback',
  keyGenerator: (req) => `auth_email:${extractNormalizedEmail(req) || ipKeyGenerator(req.ip || '')}`,
  message: {
    error: 'Too many authentication attempts for this account. Please try again in 15 minutes.'
  }
});

export const authLimiter = [authIpLimiter, authEmailLimiter];

// Security-critical vault gate: strictly fail-closed on Redis outage in production
export const verifyVaultLimiter = createRedisLimiter({
  prefix: 'verify_vault',
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  failurePolicy: 'fail-closed',
  keyGenerator: (req) => {
    const ipKey = ipKeyGenerator(req.ip || '');
    const actor =
      (req.user?._id ? String(req.user._id) : '') ||
      req.user?.id ||
      req.user?.email?.toLowerCase().trim() ||
      'anon';
    return `verify_vault:${ipKey}:${actor}`;
  },
  message: { error: 'Too many vault verification attempts. Try again in 15 minutes.' }
});

// Generous per-IP cap for shared campus/mosque/CGNAT networks during appeals; per-email cap stays strict (3/10m).
const otpIpLimiter = createRedisLimiter({
  prefix: 'otp_ip',
  windowMs: 10 * 60 * 1000,
  max: 100,
  failurePolicy: 'local-fallback',
  message: { error: 'Too many OTP requests. Please wait 10 minutes.' }
});

const otpEmailLimiter = createRedisLimiter({
  prefix: 'otp_email',
  windowMs: 10 * 60 * 1000,
  max: 3,
  failurePolicy: 'local-fallback',
  keyGenerator: (req) => `otp_email:${extractNormalizedEmail(req) || ipKeyGenerator(req.ip || '')}`,
  message: { error: 'Too many OTP requests for this email. Please wait 10 minutes.' }
});

export const otpLimiter = [otpIpLimiter, otpEmailLimiter];

export const contactLimiter = createRedisLimiter({
  prefix: 'contact_ip',
  windowMs: 60 * 60 * 1000,
  max: 15,
  failurePolicy: 'local-fallback',
  message: { error: 'Too many contact submissions. Please try again in an hour.' }
});

const paymentIpLimiter = createRedisLimiter({
  prefix: 'payment_ip',
  windowMs: 15 * 60 * 1000,
  max: 15,
  failurePolicy: 'local-fallback',
  message: { error: 'Too many payment operations. Please try again in 15 minutes.' }
});

const paymentEmailLimiter = createRedisLimiter({
  prefix: 'payment_email',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failurePolicy: 'local-fallback',
  keyGenerator: (req) =>
    `payment_email:${extractNormalizedEmail(req, 'donorEmail') || ipKeyGenerator(req.ip || '')}`,
  message: { error: 'Too many payment operations for this email. Please try again in 15 minutes.' }
});

export const paymentLimiter = [paymentIpLimiter, paymentEmailLimiter];

export const apiLimiter = createRedisLimiter({
  prefix: 'api_ip',
  windowMs: 15 * 60 * 1000,
  max: 100,
  failurePolicy: 'local-fallback',
  message: { error: 'Rate limit exceeded. Please try again later.' }
});

// Money-movement gates: strictly fail-closed on Redis outage in production
export const transferIpLimiter = createRedisLimiter({
  prefix: 'transfer_ip',
  windowMs: 15 * 60 * 1000,
  max: 15,
  failurePolicy: 'fail-closed',
  message: { error: 'Too many transfer attempts, please try again later.' }
});

export const transferUserLimiter = createRedisLimiter({
  prefix: 'transfer_user',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failurePolicy: 'fail-closed',
  keyGenerator: (req) =>
    `transfer_user:${(req.user?._id ? String(req.user._id) : '') || req.user?.id || req.user?.email || ipKeyGenerator(req.ip || '')}`,
  message: { error: 'Too many transfer attempts, please try again later.' }
});

export const ledgerEmailLimiter = createRedisLimiter({
  prefix: 'ledger_email',
  windowMs: 15 * 60 * 1000,
  max: 10,
  failurePolicy: 'local-fallback',
  keyGenerator: (req) =>
    `ledger_email:${(req.user?._id ? String(req.user._id) : '') || req.user?.email || ipKeyGenerator(req.ip || '')}`,
  message: { error: 'Too many ledger email requests. Please try again later.' }
});

export const webhookLimiter = createRedisLimiter({
  prefix: 'webhook_ip',
  windowMs: 15 * 60 * 1000,
  max: 300,
  failurePolicy: 'local-fallback',
  message: { error: 'Too many webhook requests. Please try again later.' }
});

export const healthLimiter = createRedisLimiter({
  prefix: 'health_ip',
  windowMs: 60 * 1000,
  max: 600,
  failurePolicy: 'local-fallback',
  tier: 'l1-read',
  message: { error: 'Too many readiness checks. Please slow down.' }
});

// Per-admin read limiter so multiple admins on one office IP never hit 429 during polling.
export const adminEdgeLimiter = createRedisLimiter({
  prefix: 'admin_edge',
  windowMs: 60 * 1000,
  max: 600,
  failurePolicy: 'local-fallback',
  tier: 'l1-read',
  message: { error: 'Too many requests from this network. Please wait a moment.' }
});

export const adminReadLimiter = createRedisLimiter({
  prefix: 'admin_read',
  windowMs: 60 * 1000,
  max: 120,
  failurePolicy: 'local-fallback',
  tier: 'l1-read',
  keyGenerator: (req) =>
    `admin_read:${(req.user?._id ? String(req.user._id) : '') || req.user?.id || req.user?.email || ipKeyGenerator(req.ip || '')}`,
  message: { error: 'Too many dashboard requests. Please wait a moment.' }
});
