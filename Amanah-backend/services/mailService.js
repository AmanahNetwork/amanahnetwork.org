import { Resend } from 'resend';
import { getOrgConfig } from '../config/orgConfig.js';
import { escapeHtml } from '../utils/security.js';
import { CircuitBreaker, withRetryJitter, withTimeout } from './resilience.js';
import logger from '../utils/logger.js';

const resendBreaker = new CircuitBreaker({
  name: 'resend',
  failureThreshold: 5,
  cooldownMs: 30000
});
const RESEND_TIMEOUT_MS = 8000;

/**
 * @param {unknown} err
 * @returns {boolean}
 */
const isTransientMailError = (err) => {
  const e = /** @type {{ statusCode?: unknown, status?: unknown, code?: unknown } | null} */ (err);
  const status = e?.statusCode ?? e?.status;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  return (
    typeof e?.code === 'string' &&
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND'].includes(e.code)
  );
};

const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
const resend = resendApiKey ? new Resend(resendApiKey) : null;

if (resend) {
  logger.info('Resend email service initialized successfully');
} else {
  logger.warn('RESEND_API_KEY is not configured in environment variables');
}

/**
 * @param {{ title?: string, preheader?: string, contentHtml: string, footerNote?: string }} params
 * @returns {string}
 */
export const renderOfficialEmailHtml = ({ title, preheader, contentHtml, footerNote }) => {
  const org = getOrgConfig();
  const currentYear = new Date().getFullYear();
  const safeOrgName = escapeHtml(org.name);
  const safeTagline = escapeHtml(org.tagline);
  const primary = escapeHtml(org.primaryColor);
  const accent = escapeHtml(org.accentColor);
  const logoHtml = org.logoUrl
    ? `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 12px;">
                <tr>
                  <td align="center" style="background-color: #ffffff; width: 64px; height: 64px; border-radius: 50%; border: 2.5px solid ${accent}; padding: 4px; box-shadow: 0 3px 10px rgba(0,0,0,0.25);">
                    <img
                      src="${escapeHtml(org.logoUrl)}"
                      alt="${safeOrgName}"
                      width="56"
                      height="56"
                      style="display: block; width: 56px; height: 56px; border-radius: 50%; object-fit: contain;"
                    />
                  </td>
                </tr>
              </table>`
    : '';
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title || `${org.name} Notification`)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  ${preheader ? `<div style="display: none; max-height: 0px; overflow: hidden; mso-hide: all;">${escapeHtml(preheader)}</div>` : ''}
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #f4f6f8; padding: 30px 15px;">
    <tr>
      <td align="center">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
          <tr>
            <td style="background-color: ${primary}; padding: 26px 32px 24px; text-align: center; border-bottom: 3px solid ${accent};">
              ${logoHtml}
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; letter-spacing: 2.5px; color: #ffffff; text-transform: uppercase;">
                ${safeOrgName}
              </h1>
              <p style="margin: 6px 0 0; font-size: 11px; letter-spacing: 1.5px; color: #cbd5e1; text-transform: uppercase; font-weight: 600;">
                ${safeTagline}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px 32px 24px; line-height: 1.65; font-size: 15px; color: #334155;">
              ${contentHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 22px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 12px; color: #64748b; line-height: 1.5;">
              <p style="margin: 0 0 6px;">
                <strong>${safeOrgName}</strong> &bull; Secured with Cryptographic Audit Integrity
              </p>
              ${footerNote ? `<p style="margin: 0 0 6px; color: #94a3b8; font-size: 11px;">${footerNote}</p>` : ''}
              <p style="margin: 0; color: #94a3b8; font-size: 11px;">
                &copy; ${currentYear} ${safeOrgName}. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
};

/**
 * @typedef {{
 *   from: string,
 *   to: string[],
 *   subject: string,
 *   html: string,
 *   text: string,
 *   reply_to?: string
 * }} ResendPayload
 */

/**
 * @param {{
 *   cleanTo: string,
 *   subject: string,
 *   html?: string,
 *   text?: string,
 *   replyTo?: string,
 *   fromName: string
 * }} params
 * @returns {ResendPayload}
 */
const buildResendPayload = ({ cleanTo, subject, html, text, replyTo, fromName }) => {
  const fromEmail =
    (process.env.RESEND_FROM_EMAIL || '').trim() || `${fromName} <onboarding@resend.dev>`;
  /** @type {ResendPayload} */
  const payload = {
    from: fromEmail,
    to: [cleanTo],
    subject,
    html: html || `<p>${escapeHtml(text || '')}</p>`,
    text: text || ''
  };
  if (replyTo && String(replyTo).includes('@')) payload.reply_to = String(replyTo).trim();
  return payload;
};

/**
 * @param {unknown} err
 * @param {string} fallback
 * @returns {{ success: false, error: string }}
 */
const formatSendFailure = (err, fallback) => ({
  success: false,
  error: (err instanceof Error ? err.message : /** @type {{ message?: string } | null} */ (err)?.message) || fallback
});

/**
 * @param {ResendPayload} payload
 * @returns {Promise<{ success: true, provider: 'resend', id?: string } | { success: false, error: string }>}
 */
const deliverViaResend = async (payload) => {
  if (!resend) {
    return { success: false, error: 'Resend API key is not configured' };
  }
  const client = resend;
  const { data, error } = await resendBreaker.exec(() =>
    withRetryJitter(
      () =>
        withTimeout(() => client.emails.send(payload), RESEND_TIMEOUT_MS, 'resend.emails.send'),
      { retries: 1, baseDelayMs: 200, shouldRetry: isTransientMailError }
    )
  );
  if (error) {
    logger.error({ err: error.message || error }, 'Resend API delivery failed');
    return formatSendFailure(error, 'Resend delivery failed');
  }
  logger.info({ emailId: data?.id || 'delivered' }, 'Email delivered via Resend API');
  return { success: true, provider: 'resend', id: data?.id };
};

/**
 * @param {{
 *   to: string,
 *   subject: string,
 *   html?: string,
 *   text?: string,
 *   replyTo?: string,
 *   fromName?: string
 * }} params
 * @returns {Promise<{ success: true, provider: 'resend', id?: string } | { success: false, error: string }>}
 */
export const sendMailHelper = async ({ to, subject, html, text, replyTo, fromName }) => {
  const cleanTo = String(to).toLowerCase().trim();
  if (!cleanTo || !cleanTo.includes('@')) {
    logger.error('Invalid recipient email provided to sendMailHelper');
    return { success: false, error: 'Invalid recipient email' };
  }
  if (!resend) {
    logger.warn('Email sending skipped: RESEND_API_KEY not configured');
    return { success: false, error: 'Resend API key is not configured' };
  }

  try {
    const payload = buildResendPayload({
      cleanTo,
      subject,
      html,
      text,
      replyTo,
      fromName: fromName || getOrgConfig().name
    });
    return await deliverViaResend(payload);
  } catch (resendErr) {
    logger.error(
      { err: resendErr instanceof Error ? resendErr.message : String(resendErr) },
      'Resend delivery exception'
    );
    return formatSendFailure(resendErr, 'Resend delivery exception');
  }
};

/**
 * @param {string} donorEmail
 * @param {string | null | undefined} donorName
 * @param {number} amount
 * @param {string} paymentId
 */
export const sendDonationEmail = async (donorEmail, donorName, amount, paymentId) => {
  const org = getOrgConfig();
  const safeName = escapeHtml(String(donorName || 'Valued Donor'));
  const safeOrgName = escapeHtml(org.name);
  const safePaymentId = escapeHtml(String(paymentId));
  const safeSymbol = escapeHtml(org.currencySymbol);
  const safeAmount = org.formatAmount(amount);

  const receiptHtml = renderOfficialEmailHtml({
    title: `Donation Receipt - ${org.name}`,
    preheader: `Thank you for your generous contribution of ${org.currencySymbol}${safeAmount} to ${org.name}.`,
    contentHtml: `
      <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Thank You for Your Generous Support!</h2>
      <p>Dear <strong>${safeName}</strong>,</p>
      <p>We have successfully received and verified your contribution of <strong>${safeSymbol}${safeAmount}</strong>. Your generosity directly powers transparent humanitarian relief.</p>
      <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid ${escapeHtml(org.primaryColor)}; border-radius: 6px; margin: 22px 0;">
        <p style="margin: 0 0 8px;"><strong>Donation Amount:</strong> ${safeSymbol}${safeAmount}</p>
        <p style="margin: 0 0 8px;"><strong>Payment ID:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-family: monospace;">${safePaymentId}</code></p>
        <p style="margin: 0;"><strong>Verification Status:</strong> <span style="color: #166534; font-weight: 700;">Verified &amp; Cryptographically Secured</span></p>
      </div>
      <p style="font-size: 13px; color: #64748b;">
        This donation has been recorded into the immutable ${safeOrgName} Audit Ledger to guarantee accountability.
      </p>
    `,
    footerNote: `Official Receipt &bull; Payment Reference: ${safePaymentId}`
  });

  return sendMailHelper({
    to: donorEmail,
    subject: `Donation Receipt - ${org.name}`,
    fromName: org.name,
    html: receiptHtml,
    text: `Dear ${donorName || 'Valued Donor'}, Thank you for your contribution of ${org.currency} ${amount}. Payment ID: ${paymentId}.`
  });
};
