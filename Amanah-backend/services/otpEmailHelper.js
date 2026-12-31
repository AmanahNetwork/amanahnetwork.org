import { escapeHtml } from '../utils/security.js';
import { renderOfficialEmailHtml, sendMailHelper } from './mailService.js';

/**
 * @param {ReturnType<typeof import('../config/orgConfig.js').getOrgConfig>} org
 * @param {string} otp
 */
const buildOtpEmailHtml = (org, otp) =>
  renderOfficialEmailHtml({
    title: 'Verification Code',
    preheader: `Your verification code is ${otp}. Valid for 5 minutes.`,
    contentHtml: `
      <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Verification Code</h2>
      <p>Use the secure code below to verify your email address for ${escapeHtml(org.name)}:</p>
      <div style="text-align: center; margin: 25px 0;">
        <div style="display: inline-block; background-color: #f8fafc; border: 2px dashed ${escapeHtml(org.primaryColor)}; padding: 14px 28px; border-radius: 8px; font-size: 28px; font-weight: 800; letter-spacing: 8px; color: ${escapeHtml(org.primaryColor)}; font-family: monospace;">${otp}</div>
      </div>
      <p style="font-size: 13px; color: #64748b;">This code expires in <strong>5 minutes</strong>. Never share it.</p>
    `,
    footerNote: `Security Verification &bull; ${escapeHtml(org.name)}`
  });

/**
 * @param {ReturnType<typeof import('../config/orgConfig.js').getOrgConfig>} org
 * @param {string} cleanEmail
 * @param {string} otp
 */
export const deliverOtpEmail = async (org, cleanEmail, otp) => {
  if (!process.env.RESEND_API_KEY) {
    if (process.env.NODE_ENV === 'production') {
      return { ok: false, status: 503, error: 'Email delivery service is not configured.' };
    }
    return { ok: true };
  }
  const mailRes = await sendMailHelper({
    to: cleanEmail,
    subject: `${org.name} Verification Code`,
    fromName: `${org.shortName} Verification`,
    replyTo: undefined,
    html: buildOtpEmailHtml(org, otp),
    text: `Your verification code is: ${otp}. It is valid for 5 minutes.`
  });
  if (!mailRes.success) {
    return {
      ok: false,
      status: 502,
      error: 'Failed to deliver OTP email. Please try again later.'
    };
  }
  return { ok: true };
};
