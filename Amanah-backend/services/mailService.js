import { Resend } from 'resend';
import { escapeHtml } from '../utils/security.js';

const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
const resend = resendApiKey ? new Resend(resendApiKey) : null;

if (resend) {
  console.log('[INFO] Resend email service initialized successfully');
} else {
  console.warn('[WARN] RESEND_API_KEY is not configured in environment variables');
}

export const renderOfficialEmailHtml = ({ title, preheader, contentHtml, footerNote }) => {
  const currentYear = new Date().getFullYear();
  const logoUrl = (process.env.PUBLIC_LOGO_URL || 'https://amanahnetwork.in/amanahlogo.png').trim();
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title || 'Amanah Network Notification')}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  ${preheader ? `<div style="display: none; max-height: 0px; overflow: hidden; mso-hide: all;">${escapeHtml(preheader)}</div>` : ''}
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #f4f6f8; padding: 30px 15px;">
    <tr>
      <td align="center">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
          <tr>
            <td style="background-color: #284D3D; padding: 26px 32px 24px; text-align: center; border-bottom: 3px solid #C5A059;">
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin: 0 auto 12px;">
                <tr>
                  <td align="center" style="background-color: #ffffff; width: 64px; height: 64px; border-radius: 50%; border: 2.5px solid #C5A059; padding: 4px; box-shadow: 0 3px 10px rgba(0,0,0,0.25);">
                    <img
                      src="${escapeHtml(logoUrl)}"
                      alt="Amanah Network"
                      width="56"
                      height="56"
                      style="display: block; width: 56px; height: 56px; border-radius: 50%; object-fit: contain;"
                    />
                  </td>
                </tr>
              </table>
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; letter-spacing: 2.5px; color: #ffffff; text-transform: uppercase;">
                AMANAH <span style="color: #C5A059;">NETWORK</span>
              </h1>
              <p style="margin: 6px 0 0; font-size: 11px; letter-spacing: 1.5px; color: #cbd5e1; text-transform: uppercase; font-weight: 600;">
                Transparent Humanitarian Aid Platform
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
                <strong>Amanah Network</strong> &bull; Secured with Cryptographic Audit Integrity
              </p>
              ${footerNote ? `<p style="margin: 0 0 6px; color: #94a3b8; font-size: 11px;">${footerNote}</p>` : ''}
              <p style="margin: 0; color: #94a3b8; font-size: 11px;">
                &copy; ${currentYear} Amanah Network. All rights reserved.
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

export const sendMailHelper = async ({ to, subject, html, text, replyTo, fromName = 'Amanah Network' }) => {
  const cleanTo = String(to).toLowerCase().trim();
  if (!cleanTo || !cleanTo.includes('@')) {
    console.error('[ERROR] Invalid recipient email provided to sendMailHelper:', to);
    return { success: false, error: 'Invalid recipient email' };
  }

  if (!resend) {
    console.warn(`[WARN] Email sending skipped for ${cleanTo}: RESEND_API_KEY not configured`);
    return { success: false, error: 'Resend API key is not configured' };
  }

  try {
    const fromEmail = (process.env.RESEND_FROM_EMAIL || '').trim() || `${fromName} <onboarding@resend.dev>`;
    const payload = {
      from: fromEmail,
      to: [cleanTo],
      subject,
      html: html || `<p>${escapeHtml(text || '')}</p>`,
      text: text || ''
    };
    if (replyTo && String(replyTo).includes('@')) {
      payload.reply_to = String(replyTo).trim();
    }

    const { data, error } = await resend.emails.send(payload);
    if (error) {
      console.error(`[ERROR] Resend API failed for ${cleanTo}:`, error.message || error);
      return { success: false, error: error.message || 'Resend delivery failed' };
    }

    console.log(`[INFO] Email delivered via Resend API to: ${cleanTo} (ID: ${data?.id || 'delivered'})`);
    return { success: true, provider: 'resend', id: data?.id };
  } catch (resendErr) {
    console.error(`[ERROR] Resend exception sending to ${cleanTo}:`, resendErr.message);
    return { success: false, error: resendErr.message };
  }
};

export const sendDonationEmail = async (donorEmail, donorName, amount, paymentId) => {
  const safeName = escapeHtml(String(donorName || 'Valued Donor'));
  const safePaymentId = escapeHtml(String(paymentId));
  const safeAmount = Number(amount).toLocaleString('en-IN');

  const receiptHtml = renderOfficialEmailHtml({
    title: 'Donation Receipt - Amanah Network',
    preheader: `Thank you for your generous contribution of ₹${safeAmount} to Amanah Network.`,
    contentHtml: `
      <h2 style="color: #284D3D; margin-top: 0; font-size: 20px;">Thank You for Your Generous Support!</h2>
      <p>Dear <strong>${safeName}</strong>,</p>
      <p>We have successfully received and verified your contribution of <strong>₹${safeAmount}</strong>. Your generosity directly powers transparent humanitarian relief.</p>
      <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid #284D3D; border-radius: 6px; margin: 22px 0;">
        <p style="margin: 0 0 8px;"><strong>Donation Amount:</strong> ₹${safeAmount}</p>
        <p style="margin: 0 0 8px;"><strong>Payment ID:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-family: monospace;">${safePaymentId}</code></p>
        <p style="margin: 0;"><strong>Verification Status:</strong> <span style="color: #166534; font-weight: 700;">Verified &amp; Cryptographically Secured</span></p>
      </div>
      <p style="font-size: 13px; color: #64748b;">
        This donation has been recorded into the immutable Amanah Audit Ledger to guarantee 100% accountability.
      </p>
    `,
    footerNote: `Official Receipt &bull; Payment Reference: ${safePaymentId}`
  });

  return sendMailHelper({
    to: donorEmail,
    subject: 'Donation Receipt - Amanah Network',
    fromName: 'Amanah Network',
    html: receiptHtml,
    text: `Dear ${donorName || 'Valued Donor'}, Thank you for your contribution of INR ${amount}. Payment ID: ${paymentId}.`
  });
};