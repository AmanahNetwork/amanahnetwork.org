import crypto from 'crypto';
import { getOtpSecret } from '../config/env.js';

export const safeCompare = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

export const escapeRegex = (str) => {
  if (typeof str !== 'string') return '';
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

export const maskAccountNumber = (acc) => {
  const str = String(acc || '').trim();
  if (str.length <= 4) return '****';
  return '****' + str.slice(-4);
};

export const escapeHtml = (str) => {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
};

export const sanitizeNoSqlInPlace = (target) => {
  if (!target || typeof target !== 'object') return;
  for (const key of Object.keys(target)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete target[key];
    } else if (typeof target[key] === 'object' && target[key] !== null) {
      sanitizeNoSqlInPlace(target[key]);
    }
  }
};

export const hashOtp = (email, otp) =>
  crypto
    .createHmac('sha256', getOtpSecret())
    .update(`${email}:${otp}`)
    .digest('hex');

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  'guerrillamail.com',
  '10minutemail.com',
  'yopmail.com',
  'throwawaymail.com',
  'fakeinbox.com',
  'trashmail.com'
]);

export const validateEmailAddress = (rawEmail) => {
  const cleanEmail = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const emailRegex = /^[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/;
  if (!cleanEmail || cleanEmail.length > 254 || cleanEmail.includes('..') || !emailRegex.test(cleanEmail)) {
    return { valid: false, email: cleanEmail, error: 'Please enter a valid email address.' };
  }
  const domain = cleanEmail.split('@')[1];
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return { valid: false, email: cleanEmail, error: 'Disposable email addresses are not permitted.' };
  }
  return { valid: true, email: cleanEmail };
};

export const validatePhoneNumber = (rawPhone) => {
  const rawStr = String(rawPhone || '').trim();
  const hasInternationalPrefix = rawStr.startsWith('+');
  const cleanPhone = rawStr.replace(/[\s\-+()]/g, '');
  if (!/^\d{10,15}$/.test(cleanPhone)) {
    return { valid: false, phone: cleanPhone, error: 'Please enter a valid mobile number (10 to 15 digits).' };
  }
  if (/^(\d)\1+$/.test(cleanPhone) || '0123456789012345'.includes(cleanPhone) || '987654321098765'.includes(cleanPhone)) {
    return { valid: false, phone: cleanPhone, error: 'Please enter a genuine mobile number.' };
  }
  // Enforce Indian mobile prefix only for local 10-digit numbers without an explicit international prefix
  if (!hasInternationalPrefix && cleanPhone.length === 10 && !/^[6-9]\d{9}$/.test(cleanPhone)) {
    return { valid: false, phone: cleanPhone, error: 'Please enter a valid 10-digit mobile number.' };
  }
  return { valid: true, phone: cleanPhone };
};
