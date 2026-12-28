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

export function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!a.length || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return crypto.timingSafeEqual(bufA, bufB);
}

export function escapeRegex(str) {
  return String(str ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function maskAccountNumber(accountNumber) {
  const digits = String(accountNumber ?? '').replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `****${digits.slice(-4)}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function sanitizeNoSqlInPlace(obj) {
  if (!obj || typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      sanitizeNoSqlInPlace(obj[i]);
    }
    return obj;
  }

  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
      continue;
    }
    const value = obj[key];
    if (value && typeof value === 'object') {
      sanitizeNoSqlInPlace(value);
    }
  }
  return obj;
}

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

const isValidDomainName = (domain) => {
  if (!domain || domain.includes('..')) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) => DOMAIN_LABEL_REGEX.test(label));
};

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
