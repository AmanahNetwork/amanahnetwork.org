import express from 'express';
import { escapeHtml, validateEmailAddress, validatePhoneNumber } from '../utils/security.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { botProtection } from '../middleware/security.js';
import { contactLimiter } from '../middleware/rateLimiters.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import logger from '../utils/logger.js';

const router = express.Router();

router.post('/api/contact', contactLimiter, botProtection, async (req, res) => {
  const { name, mobile, email, message } = req.body || {};
  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Full Name, Email Address, and Message are required.' });
  }

  const trimmedName = String(name).trim();
  const trimmedMessage = String(message).trim();
  if (!trimmedName || trimmedName.length > 25) {
    return res.status(400).json({ error: 'Full Name must be between 1 and 25 characters.' });
  }

  if (!trimmedMessage || trimmedMessage.length > 500) {
    return res.status(400).json({ error: 'Why do you want to join section cannot exceed 500 characters.' });
  }

  const emailCheck = validateEmailAddress(email);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.error });
  }

  let cleanMobile = 'Not provided';
  if (mobile && String(mobile).trim()) {
    const phoneCheck = validatePhoneNumber(mobile);
    if (!phoneCheck.valid) {
      return res.status(400).json({ error: phoneCheck.error });
    }
    cleanMobile = phoneCheck.phone;
  }

  const safeName = escapeHtml(trimmedName);
  const safeEmail = escapeHtml(emailCheck.email);
  const safeMobile = escapeHtml(cleanMobile);
  const safeMessage = escapeHtml(trimmedMessage);

  const org = getOrgConfig();
  const recipient = org.contactEmail;
  if (!recipient) {
    logger.error('CONTACT_RECEIVER_EMAIL is not configured');
    return res.status(503).json({ error: 'Contact inbox is not configured.' });
  }
  const safeOrgName = escapeHtml(org.name);
  const contactHtml = renderOfficialEmailHtml({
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

  try {
    const mailResult = await sendMailHelper({
      to: recipient,
      replyTo: emailCheck.email,
      subject: `New Contact Submission: ${safeName}`,
      fromName: `${org.shortName} Contact Portal`,
      html: contactHtml,
      text: `New Contact Submission:\nFull Name: ${trimmedName}\nEmail: ${emailCheck.email}\nMobile: ${cleanMobile}\nMessage:\n${trimmedMessage}`
    });

    if (!mailResult.success) {
      logger.error({ err: mailResult.error }, 'Contact mail delivery failed');
      return res.status(502).json({ error: 'Unable to deliver contact application right now. Please try again later.' });
    }

    logger.info('Contact application delivered via Resend');
    return res.status(200).json({ message: 'Application submitted successfully.' });
  } catch (err) {
    logger.error({ err: err.message }, 'Unexpected contact mailer error');
    return res.status(500).json({ error: 'Failed to process contact submission.' });
  }
});

export default router;
