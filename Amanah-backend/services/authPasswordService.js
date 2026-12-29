import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import OtpVerification from '../models/OtpVerification.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { escapeHtml, safeCompare } from '../utils/security.js';
import { renderOfficialEmailHtml, sendMailHelper } from './mailService.js';
import { verifyAdminStepUp } from './mfaService.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 12;

/**
 * @typedef {{
 *   _id?: unknown,
 *   name?: string,
 *   email?: string,
 *   password?: string,
 *   tokenVersion?: number,
 *   totpEnabled?: boolean,
 *   failedLoginAttempts?: number,
 *   lockUntil?: Date | string | null,
 *   save: () => Promise<unknown>
 * }} LockableAccount
 */

/** @param {LockableAccount} account */
export async function handleFailedLogin(account) {
  account.failedLoginAttempts = (account.failedLoginAttempts || 0) + 1;
  if (account.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
    account.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
  }
  await account.save();
}

/** @param {LockableAccount} account */
export async function clearLoginLock(account) {
  if (account.failedLoginAttempts || account.lockUntil) {
    account.failedLoginAttempts = 0;
    account.lockUntil = null;
    await account.save();
  }
}

/**
 * @param {Date | string | number} lockUntil
 * @returns {number}
 */
export function getRemainingLockMinutes(lockUntil) {
  const remainingMs = new Date(lockUntil).getTime() - Date.now();
  return remainingMs > 0 ? Math.ceil(remainingMs / 60000) : 0;
}

/**
 * @param {string} rawToken
 * @returns {string}
 */
export function hashResetToken(rawToken) {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error('Server Configuration Error: JWT_SECRET missing');
  }
  return crypto.createHmac('sha256', secret).update(String(rawToken)).digest('hex');
}

/**
 * @param {{ name?: string }} agent
 * @param {string} cleanEmail
 */
export async function issuePasswordResetToken(agent, cleanEmail) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);

  await OtpVerification.findOneAndUpdate(
    { email: `reset:agent:${cleanEmail}` },
    {
      $set: {
        otpHash: tokenHash,
        verified: false,
        attempts: 0,
        lastSentAt: new Date(),
        expiresAt
      }
    },
    { upsert: true, returnDocument: 'after' }
  );

  const safeName = escapeHtml(agent.name || 'Agent');
  const org = getOrgConfig();
  const html = renderOfficialEmailHtml({
    title: `Password Reset Request - ${org.name}`,
    preheader: `Your ${org.name} password reset token expires in 15 minutes.`,
    contentHtml: `
      <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Password Reset Request</h2>
      <p>Hello ${safeName},</p>
      <p>We received a request to reset the password for <strong>${escapeHtml(cleanEmail)}</strong>.</p>
      <p style="font-size: 13px; color: #475569;">Reset Token (expires in 15 minutes): <code style="word-break: break-all;">${escapeHtml(rawToken)}</code></p>
      <p style="font-size: 12px; color: #64748b;">If you did not request this, ignore this email. Your current password remains unchanged.</p>
    `,
    footerNote: `${escapeHtml(org.name)} Security`
  });

  await sendMailHelper({
    to: cleanEmail,
    subject: `${org.name} Password Reset Token`,
    text: `Your password reset token (expires in 15 minutes): ${rawToken}`,
    html
  });
}

/**
 * @param {{ token: string, newPassword: string, totpCode?: string }} params
 */
export async function verifyAndApplyPasswordReset({ token, newPassword, totpCode }) {
  const expectedHash = hashResetToken(token.trim().toLowerCase());
  const matchedRecord = await OtpVerification.findOne({
    otpHash: expectedHash,
    email: /^reset:agent:/i,
    expiresAt: { $gt: new Date() }
  });

  if (!matchedRecord || !safeCompare(matchedRecord.otpHash, expectedHash)) {
    return { ok: false, status: 400, error: 'Invalid or expired reset token.' };
  }

  const cleanEmail = matchedRecord.email.replace(/^reset:agent:/i, '');
  const account = await AuthorizedAgent.findOne({ email: cleanEmail }).select(
    '+totpSecretEncrypted'
  );
  if (!account) {
    return { ok: false, status: 400, error: 'Invalid or expired reset token.' };
  }

  if (account.totpEnabled) {
    const cleanTotp = String(totpCode || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanTotp)) {
      return { ok: false, status: 403, error: '6-digit authenticator code is required.' };
    }
    const mfaCheck = await verifyAdminStepUp({ adminId: account._id, totpCode: cleanTotp });
    if (!mfaCheck?.ok) {
      return { ok: false, status: 403, error: 'Invalid or expired authenticator code.' };
    }
  }

  account.password = newPassword;
  account.tokenVersion = (account.tokenVersion ?? 0) + 1;
  account.failedLoginAttempts = 0;
  account.lockUntil = null;
  await account.save();

  await OtpVerification.deleteOne({ _id: matchedRecord._id });
  return { ok: true, account, cleanEmail };
}
