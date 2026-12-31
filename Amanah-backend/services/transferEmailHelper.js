import { escapeHtml } from '../utils/security.js';
import { renderOfficialEmailHtml, sendMailHelper } from './mailService.js';
import logger from '../utils/logger.js';

/**
 * @param {{
 *   email: string,
 *   orgName: string,
 *   amount: number,
 *   maskedAcc: string,
 *   txId: unknown,
 *   org: ReturnType<typeof import('../config/orgConfig.js').getOrgConfig>
 * }} params
 */
export async function sendDisbursementEmail({ email, orgName, amount, maskedAcc, txId, org }) {
  if (!email) return;
  try {
    const safeOrgName = escapeHtml(orgName);
    const safeAmt = org.formatAmount(amount);
    const safeSymbol = escapeHtml(org.currencySymbol);
    const html = renderOfficialEmailHtml({
      title: 'Aid Disbursement Confirmation',
      preheader: `Aid disbursement of ${org.currencySymbol}${safeAmt} processed for ${safeOrgName}.`,
      contentHtml: `
        <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Aid Disbursement Recorded</h2>
        <p>Hello <strong>${safeOrgName}</strong>,</p>
        <p>Your approved humanitarian aid disbursement has been recorded on the ${escapeHtml(org.name)} Governance Ledger (manual bank settlement applies unless automated payout rails are enabled).</p>
        <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid ${escapeHtml(org.primaryColor)}; border-radius: 6px; margin: 22px 0;">
          <p style="margin: 0 0 8px;"><strong>Organization / Beneficiary:</strong> ${safeOrgName}</p>
          <p style="margin: 0 0 8px;"><strong>Disbursed Amount:</strong> ${safeSymbol}${safeAmt}</p>
          <p style="margin: 0 0 8px;"><strong>Account Number:</strong> ${maskedAcc}</p>
          <p style="margin: 0;"><strong>Transaction ID:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-family: monospace;">${txId}</code></p>
        </div>
        <p style="font-size: 13px; color: #64748b;">This transaction has been logged onto the ${escapeHtml(org.name)} Governance Ledger.</p>
      `,
      footerNote: `Disbursement Confirmation &bull; Reference ID: ${txId}`
    });
    await sendMailHelper({
      to: email,
      subject: `Aid Disbursement Confirmation - ${org.name}`,
      fromName: `${org.shortName} Governance`,
      html,
      text: `Hello ${orgName}, your disbursement of ${org.currency} ${amount} has been recorded for account ${maskedAcc}. Transaction ID: ${txId}.`
    });
  } catch (mailErr) {
    logger.error(
      { err: mailErr instanceof Error ? mailErr.message : String(mailErr) },
      'Disbursement mail warning'
    );
  }
}
