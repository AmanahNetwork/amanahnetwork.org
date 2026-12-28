import type { EmailValidationResult, PhoneValidationResult } from '../types/domain';

const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  'mailinator.com',
  'tempmail.com',
  'guerrillamail.com',
  '10minutemail.com',
  'yopmail.com',
  'throwawaymail.com',
  'fakeinbox.com',
  'trashmail.com'
]);

export function validateEmailAddress(rawEmail: unknown): EmailValidationResult {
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
}

export function validatePhoneNumber(rawPhone: unknown): PhoneValidationResult {
  const cleanPhone = String(rawPhone ?? '').trim().replace(/[\s\-+()]/g, '');
  if (!/^\d{10,15}$/.test(cleanPhone)) {
    return { valid: false, phone: cleanPhone, error: 'Please enter a valid mobile number (10 to 15 digits).' };
  }
  if (
    /^(\d)\1+$/.test(cleanPhone) ||
    '0123456789012345'.includes(cleanPhone) ||
    '987654321098765'.includes(cleanPhone)
  ) {
    return { valid: false, phone: cleanPhone, error: 'Please enter a genuine mobile number.' };
  }
  if (cleanPhone.length === 10 && !/^[6-9]\d{9}$/.test(cleanPhone)) {
    return { valid: false, phone: cleanPhone, error: 'Please enter a valid 10-digit mobile number.' };
  }
  return { valid: true, phone: cleanPhone };
}
