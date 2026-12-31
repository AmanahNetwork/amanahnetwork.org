import { getOrgConfig } from '../config/orgConfig.js';
import { escapeHtml } from '../utils/security.js';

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
