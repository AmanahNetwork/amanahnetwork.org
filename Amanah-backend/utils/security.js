// @ts-check
import crypto from 'crypto';
import { getOtpSecret } from '../config/env.js';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'tempmail.com',
  'throwaway.email',
  'yopmail.com',
  'sharklasers.com',
  'trashmail.com'
]);

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!a.length || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return crypto.timingSafeEqual(bufA, bufB);
}

/** @param {unknown} str */
export function escapeRegex(str) {
  return String(str ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** @param {unknown} accountNumber */
export function maskAccountNumber(accountNumber) {
  const digits = String(accountNumber ?? '').replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `****${digits.slice(-4)}`;
}

/** @param {unknown} str */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** @param {string} key */
const isUnsafeObjectKey = (key) =>
  UNSAFE_OBJECT_KEYS.has(key) || key.startsWith('$') || key.includes('.');

/**
 * @param {unknown} obj
 * @returns {unknown}
 */
export function sanitizeNoSqlInPlace(obj) {
  if (!obj || typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      sanitizeNoSqlInPlace(obj[i]);
    }
    return obj;
  }

  const record = /** @type {Record<string, unknown>} */ (obj);
  for (const key of Object.keys(record)) {
    if (isUnsafeObjectKey(key)) {
      Reflect.deleteProperty(record, key);
      continue;
    }
    const value = Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
    if (value && typeof value === 'object') {
      sanitizeNoSqlInPlace(value);
    }
  }
  return obj;
}

/**
 * @param {unknown} email
 * @param {unknown} otp
 * @returns {string}
 */
export function hashOtp(email, otp) {
  const secret = getOtpSecret();
  const normalizedEmail = String(email ?? '')
    .toLowerCase()
    .trim();
  const normalizedOtp = String(otp ?? '').trim();
  return crypto
    .createHmac('sha256', secret)
    .update(`${normalizedEmail}:${normalizedOtp}`)
    .digest('hex');
}

const DOMAIN_LABEL_REGEX = /^[a-z0-9-]+$/;

/** @param {string} domain */
const isValidDomainName = (domain) => {
  if (!domain || domain.includes('..')) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) => DOMAIN_LABEL_REGEX.test(label));
};

/** @param {unknown} email */
export function validateEmailAddress(email) {
  if (typeof email !== 'string') return { valid: false, error: 'Email address is required.' };
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 254)
    return { valid: false, error: 'Invalid email address.' };
  const parts = normalized.split('@');
  if (parts.length !== 2) return { valid: false, error: 'Invalid email address format.' };
  const [local, domain] = parts;
  if (!local || local.includes('..') || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) {
    return { valid: false, error: 'Invalid email local part.' };
  }
  if (!isValidDomainName(domain)) return { valid: false, error: 'Invalid email domain.' };
  if (DISPOSABLE_DOMAINS.has(domain))
    return { valid: false, error: 'Disposable email addresses are not permitted.' };
  return { valid: true, email: normalized };
}

/** @param {unknown} phone */
export function validatePhoneNumber(phone) {
  if (typeof phone !== 'string' && typeof phone !== 'number') {
    return { valid: false, error: 'Phone number is required.' };
  }
  const raw = String(phone).trim();
  const hasPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');

  if (/^(\d)\1{6,}$/.test(digits)) {
    return { valid: false, error: 'Invalid phone number.' };
  }

  if (hasPlus) {
    if (digits.length < 8 || digits.length > 15) {
      return { valid: false, error: 'Invalid international phone number.' };
    }
    return { valid: true, phone: `+${digits}` };
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return { valid: false, error: 'Enter a valid 10-digit Indian mobile number.' };
  }
  return { valid: true, phone: digits };
}
