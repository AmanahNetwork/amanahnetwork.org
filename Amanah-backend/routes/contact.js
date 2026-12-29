import express from 'express';
import { escapeHtml, validateEmailAddress, validatePhoneNumber } from '../utils/security.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { contactSchema } from '../config/schemas.js';
import { validateBody } from '../middleware/validate.js';
import { botProtection } from '../middleware/security.js';
import { contactLimiter } from '../middleware/rateLimiters.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import logger from '../utils/logger.js';

const router = express.Router();

/**
 * @param {{
 *   org: ReturnType<typeof getOrgConfig>,
 *   safeName: string,
 *   safeEmail: string,
 *   safeMobile: string,
 *   safeMessage: string
 * }} params
 */
const buildContactEmailHtml = ({ org, safeName, safeEmail, safeMobile, safeMessage }) => {
  const safeOrgName = escapeHtml(org.name);
  return renderOfficialEmailHtml({
    title: `New Contact Submission: ${safeName}`,
    preheader: `New contact submission from ${safeName} (${safeEmail})`,
    contentHtml: `
      <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">New Contact / Association Application</h2>
      <p>A new inquiry has been submitted through the public ${safeOrgName} portal.</p>
      <div style="background-color: #f8fafc; padding: 20px; border-left: 4px solid ${escapeHtml(org.accentColor)}; border-radius: 6px; margin: 20px 0;">
        <p style="margin: 0 0 8px;"><strong>Full Name:</strong> ${safeName}</p>
        <p style="margin: 0 0 8px;"><strong>Email Address:</strong> <a href="mailto:${safeEmail}" style="color: ${escapeHtml(org.primaryColor)}; font-weight: 600;">${safeEmail}</a></p>
        <p style="margin: 0;"><strong>Mobile Number:</strong> ${safeMobile}</p>
      </div>
      <p style="margin: 18px 0 8px; font-weight: 700; color: #1e293b;">Why do you want to join / Message:</p>
      <div style="background-color: #f1f5f9; padding: 18px; border-radius: 6px; font-style: italic; white-space: pre-wrap; color: #334155; line-height: 1.6;">${safeMessage}</div>
    `,
    footerNote: 'Reply directly to this email to respond to the applicant.'
  });
};

/** @param {unknown} mobile */
const normalizeOptionalMobile = (mobile) => {
  if (!mobile) return { valid: true, phone: 'Not provided' };
  return validatePhoneNumber(mobile);
};

router.post(
  '/api/contact',
  contactLimiter,
  botProtection,
  validateBody(contactSchema),
  async (req, res) => {
    const { name, mobile, email, message } =
      /** @type {{ name: string, mobile?: string, email: string, message: string }} */ (
        req.validatedBody
      );
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.error });

    const phoneCheck = normalizeOptionalMobile(mobile);
    if (!phoneCheck.valid) return res.status(400).json({ error: phoneCheck.error });

    const org = getOrgConfig();
    if (!org.contactEmail) {
      logger.error('CONTACT_RECEIVER_EMAIL is not configured');
      return res.status(503).json({ error: 'Contact inbox is not configured.' });
    }

    const safeName = escapeHtml(name);
    const contactHtml = buildContactEmailHtml({
      org,
      safeName,
      safeEmail: escapeHtml(emailCheck.email),
      safeMobile: escapeHtml(phoneCheck.phone),
      safeMessage: escapeHtml(message)
    });

    try {
      const mailResult = await sendMailHelper({
        to: org.contactEmail,
        replyTo: emailCheck.email,
        subject: `New Contact Submission: ${safeName}`,
        fromName: `${org.shortName} Contact Portal`,
        html: contactHtml,
        text: `New Contact Submission:\nFull Name: ${name}\nEmail: ${emailCheck.email}\nMobile: ${phoneCheck.phone}\nMessage:\n${message}`
      });
      if (!mailResult.success) {
        logger.error(
          { err: 'error' in mailResult ? mailResult.error : undefined },
          'Contact mail delivery failed'
        );
        return res.status(502).json({
          error: 'Unable to deliver contact application right now. Please try again later.'
        });
      }
      logger.info('Contact application delivered via Resend');
      return res.status(200).json({ message: 'Application submitted successfully.' });
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Unexpected contact mailer error'
      );
      return res.status(500).json({ error: 'Failed to process contact submission.' });
    }
  }
);

export default router;
