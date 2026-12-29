import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { escapeHtml } from '../utils/security.js';
import { toMinorUnits } from '../utils/money.js';
import { renderOfficialEmailHtml, sendMailHelper } from './mailService.js';
import logger from '../utils/logger.js';

/**
 * @typedef {typeof import('../config/orgConfig.js').getOrgConfig} GetOrgConfig
 *
 * @typedef {{
 *   _id: unknown,
 *   status: string,
 *   responsePayload?: unknown,
 *   failureReason?: string | null
 * }} ExistingTransfer
 *
 * @typedef {{
 *   orgName: string,
 *   address?: string,
 *   ciaNumber?: string,
 *   email?: string,
 *   amount: number | string,
 *   accountNumber: string,
 *   ifscCode: string
 * }} TransferInput
 *
 * @typedef {{
 *   orgName: string,
 *   address: string,
 *   ciaNumber: string,
 *   email: string,
 *   amount: number,
 *   accountNumber: string,
 *   ifscCode: string,
 *   idempotencyKey: string,
 *   status: 'PENDING',
 *   senderEmail: string,
 *   authorizedAt: Date,
 *   agentId?: unknown
 * }} TransferPayload
 *
 * @typedef {{
 *   headers?: Record<string, string | string[] | undefined>,
 *   socket?: { remoteAddress?: string },
 *   ip?: string,
 *   user?: { _id?: unknown, email?: string, role?: string }
 * }} TransferRequest
 *
 * @typedef {{
 *   code?: unknown,
 *   status?: unknown,
 *   message?: string,
 *   isDefinitiveFailure?: boolean
 * }} TransferErrorLike
 */

/**
 * @param {ExistingTransfer} existing
 * @param {string} maskedAcc
 */
export function checkExistingTransfer(existing, maskedAcc) {
  if (existing.status === 'SETTLED') {
    return {
      status: 200,
      body: existing.responsePayload || {
        message: 'Payment Successful',
        replayed: true,
        status: existing.status,
        transactionId: existing._id,
        accountNumber: maskedAcc
      }
    };
  }
  if (existing.status === 'FAILED') {
    return {
      status: 409,
      body: {
        error: 'Previous transfer with this Idempotency-Key failed.',
        status: existing.status,
        transactionId: existing._id,
        failureReason: existing.failureReason
      }
    };
  }
  return {
    status: 409,
    body: {
      error: 'A transfer with this Idempotency-Key is already in progress.',
      status: existing.status,
      transactionId: existing._id
    }
  };
}

/**
 * @param {{
 *   email: string,
 *   orgName: string,
 *   amount: number,
 *   maskedAcc: string,
 *   txId: unknown,
 *   org: ReturnType<GetOrgConfig>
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

/**
 * @param {{
 *   req: TransferRequest,
 *   email?: string,
 *   transferData: TransferInput,
 *   idempotencyKey: string,
 *   org: ReturnType<GetOrgConfig>
 * }} params
 * @returns {TransferPayload}
 */
export const buildTransferPayload = ({ req, email, transferData, idempotencyKey, org }) => ({
  orgName: String(transferData.orgName).trim(),
  address: String(transferData.address || '').trim(),
  ciaNumber: String(transferData.ciaNumber || '').trim(),
  email: transferData.email ? String(transferData.email).toLowerCase().trim() : '',
  amount: Number(transferData.amount),
  accountNumber: String(transferData.accountNumber).trim(),
  ifscCode: String(transferData.ifscCode).trim().toUpperCase(),
  idempotencyKey,
  status: 'PENDING',
  senderEmail: req.user?.email || email || org.governanceEmail || 'governance@example.invalid',
  authorizedAt: new Date(),
  ...(req.user?.role === 'AGENT' ? { agentId: req.user._id } : {})
});

/**
 * @param {unknown} id
 * @param {string} failureReason
 */
export const markTransferFailed = (id, failureReason) =>
  TransferAid.updateOne({ _id: id }, { $set: { status: 'FAILED', failureReason } });

/** @param {TransferPayload} payload */
export const createPendingTransfer = async (payload) => {
  try {
    return { doc: await TransferAid.create(payload) };
  } catch (err) {
    if (/** @type {TransferErrorLike | null} */ (err)?.code === 11000) {
      return {
        errorResponse: {
          status: 409,
          body: { error: 'Duplicate Idempotency-Key: transfer is already being processed.' }
        }
      };
    }
    throw err;
  }
};

/**
 * @param {{
 *   transferDoc: { _id: unknown },
 *   org: ReturnType<GetOrgConfig>,
 *   amount: number,
 *   error: TransferErrorLike | null | undefined
 * }} params
 */
const refundDefinitiveFailure = async ({ transferDoc, org, amount, error }) => {
  await TreasuryReserve.findOneAndUpdate(
    { _id: org.reserveId },
    { $inc: { balance: amount, balanceMinor: toMinorUnits(amount) } }
  );
  await markTransferFailed(transferDoc._id, error?.message || 'PAYOUT_REJECTED');
  return {
    status: 502,
    body: {
      error: 'Payout rejected by provider; reserve refunded.',
      status: 'FAILED',
      transactionId: transferDoc._id
    }
  };
};

/**
 * @param {{ _id: unknown }} transferDoc
 * @param {TransferErrorLike | null | undefined} error
 */
const reconcileAbortedTransfer = async (transferDoc, error) => {
  const current = await TransferAid.findById(transferDoc._id).select('status').lean();
  if (current?.status === 'INITIATED') {
    return {
      status: 202,
      body: {
        ok: false,
        status: 'INITIATED',
        transactionId: transferDoc._id,
        message: 'Payout status is pending confirmation. Retry with the same Idempotency-Key.'
      }
    };
  }
  if (current?.status === 'PENDING') {
    await markTransferFailed(transferDoc._id, error?.message || 'TRANSFER_ABORTED');
  }
  return null;
};

/**
 * @param {{ _id: unknown } | null} transferDoc
 * @param {TransferErrorLike | null} err
 * @param {number} amount
 * @returns {boolean}
 */
const isDefinitiveRefundable = (transferDoc, err, amount) =>
  Boolean(transferDoc && err && err.isDefinitiveFailure && amount > 0);

/**
 * @param {TransferErrorLike | null} err
 */
const formatTransferErrorResponse = (err) => {
  if (err && err.status === 503) {
    return { status: 503, body: { error: err.message } };
  }
  logger.error({ err: err && err.message ? err.message : err }, 'Transfer transaction aborted');
  const message =
    process.env.NODE_ENV === 'production' ? 'Transfer failed.' : err ? err.message : undefined;
  return { status: 500, body: { error: message } };
};

/**
 * @param {{
 *   error: unknown,
 *   session: import('mongoose').ClientSession | null,
 *   transferDoc: { _id: unknown } | null,
 *   org: ReturnType<GetOrgConfig>,
 *   amount: number
 * }} params
 */
export const handleTransferError = async ({ error, session, transferDoc, org, amount }) => {
  const err = /** @type {TransferErrorLike | null} */ (error);
  if (session) await session.abortTransaction().catch(() => {});
  if (transferDoc && isDefinitiveRefundable(transferDoc, err, amount)) {
    return refundDefinitiveFailure({ transferDoc, org, amount, error: err });
  }
  if (transferDoc && (!err || err.code !== 11000)) {
    const pendingRes = await reconcileAbortedTransfer(transferDoc, err);
    if (pendingRes) return pendingRes;
  }
  return formatTransferErrorResponse(err);
};
