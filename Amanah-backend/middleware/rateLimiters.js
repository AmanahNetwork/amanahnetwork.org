import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { createMongoStore } from '../services/rateLimitStore.js';

const extractNormalizedEmail = (req, field = 'email') => {
  const raw = req.body?.[field] ?? req.body?.email;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
};

const createMongoLimiter = ({ prefix, windowMs, max, message, keyGenerator, skipSuccessfulRequests = false }) =>
  rateLimit({
    store: createMongoStore(windowMs, prefix),
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator: keyGenerator || ((req) => `${prefix}:${ipKeyGenerator(req.ip)}`),
    message
  });

const authIpLimiter = createMongoLimiter({
  prefix: 'auth_ip',
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  message: { error: 'Too many authentication attempts. Please try again in 15 minutes.' }
});

const authEmailLimiter = createMongoLimiter({
  prefix: 'auth_email',
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `auth_email:${extractNormalizedEmail(req) || ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many authentication attempts for this account. Please try again in 15 minutes.' }
});

export const authLimiter = [authIpLimiter, authEmailLimiter];

export const verifyVaultLimiter = createMongoLimiter({
  prefix: 'verify_vault',
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const ipKey = ipKeyGenerator(req.ip);
    const actor = req.user?._id?.toString() || req.user?.id || req.user?.email?.toLowerCase().trim() || 'anon';
    return `verify_vault:${ipKey}:${actor}`;
  },
  message: { error: 'Too many vault verification attempts. Try again in 15 minutes.' }
});

const otpIpLimiter = createMongoLimiter({
  prefix: 'otp_ip',
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: { error: 'Too many OTP requests. Please wait 10 minutes.' }
});

const otpEmailLimiter = createMongoLimiter({
  prefix: 'otp_email',
  windowMs: 10 * 60 * 1000,
  max: 3,
  keyGenerator: (req) => `otp_email:${extractNormalizedEmail(req) || ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many OTP requests for this email. Please wait 10 minutes.' }
});

export const otpLimiter = [otpIpLimiter, otpEmailLimiter];

export const contactLimiter = createMongoLimiter({
  prefix: 'contact_ip',
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: 'Too many contact submissions. Please try again in an hour.' }
});

const paymentIpLimiter = createMongoLimiter({
  prefix: 'payment_ip',
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'Too many payment operations. Please try again in 15 minutes.' }
});

const paymentEmailLimiter = createMongoLimiter({
  prefix: 'payment_email',
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `payment_email:${extractNormalizedEmail(req, 'donorEmail') || ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many payment operations for this email. Please try again in 15 minutes.' }
});

export const paymentLimiter = [paymentIpLimiter, paymentEmailLimiter];

export const apiLimiter = createMongoLimiter({
  prefix: 'api_ip',
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { error: 'Rate limit exceeded. Please try again later.' }
});

export const transferIpLimiter = createMongoLimiter({
  prefix: 'transfer_ip',
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'Too many transfer attempts, please try again later.' }
});

export const transferUserLimiter = createMongoLimiter({
  prefix: 'transfer_user',
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `transfer_user:${req.user?._id || req.user?.id || req.user?.email || ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many transfer attempts, please try again later.' }
});

export const ledgerEmailLimiter = createMongoLimiter({
  prefix: 'ledger_email',
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `ledger_email:${req.user?._id || req.user?.email || ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many ledger email requests. Please try again later.' }
});