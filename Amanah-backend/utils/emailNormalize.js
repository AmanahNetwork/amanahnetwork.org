import { validateEmailAddress } from './security.js';

/**
 * Canonical lookup/storage key for OTP and enrollment matching.
 * Preserves Gmail dots and plus tags so OTP records match the exact
 * inbox address the user verified.
 */
export function normalizeOtpEmail(rawEmail) {
    if (typeof rawEmail !== 'string') return '';
    const check = validateEmailAddress(rawEmail.trim());
    if (check?.valid && check.email) {
        return String(check.email).trim().toLowerCase();
    }
    return rawEmail.trim().toLowerCase();
}