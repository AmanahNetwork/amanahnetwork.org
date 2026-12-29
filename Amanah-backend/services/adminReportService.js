import AidRequest from '../models/AidRequest.js';
import AuditLog from '../models/AuditLog.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { escapeHtml, maskAccountNumber } from '../utils/security.js';
import { isEncryptedField } from '../utils/fieldEncryption.js';
import { renderOfficialEmailHtml } from './mailService.js';

const ALLOWED_ACTION_TYPES = new Set(['RECEIVED', 'SPENT']);

/**
 * @param {{ page?: string | number, limit?: string | number } | null | undefined} query
 * @param {{ defaultLimit?: number, maxLimit?: number }} [options]
 * @returns {{ page: number, limit: number, skip: number }}
 */
export const parsePagination = (query, { defaultLimit = 50, maxLimit = 200 } = {}) => {
  const page = Math.max(1, Number.parseInt(String(query?.page ?? ''), 10) || 1);
  const limit = Math.min(
    maxLimit,
    Math.max(1, Number.parseInt(String(query?.limit ?? ''), 10) || defaultLimit)
  );
  return { page, limit, skip: (page - 1) * limit };
};

/**
 * @param {unknown} val
 * @returns {val is string}
 */
const isDefinedString = (val) => Boolean(val && typeof val === 'string' && val !== 'undefined');

/**
 * @param {unknown} from
 * @param {unknown} to
 * @returns {{ $gte: Date, $lte: Date } | null}
 */
const buildTimestampRange = (from, to) => {
  if (!isDefinedString(from) || !isDefinedString(to)) return null;
  const startDate = new Date(from);
  const endDate = new Date(to);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return null;
  endDate.setUTCHours(23, 59, 59, 999);
  return { $gte: startDate, $lte: endDate };
};

/**
 * @param {{ from?: unknown, to?: unknown, actionType?: unknown }} params
 * @returns {Record<string, unknown>}
 */
export const buildLedgerQuery = ({ from, to, actionType }) => {
  /** @type {Record<string, unknown>} */
  const query = {};
  const range = buildTimestampRange(from, to);
  if (range) query.timestamp = range;
  if (isDefinedString(actionType) && actionType !== 'ALL') {
    const normalized = String(actionType).trim().toUpperCase();
    query.actionType = ALLOWED_ACTION_TYPES.has(normalized) ? normalized : '__INVALID__';
  }
  return query;
};

/**
 * @param {{
 *   ledgerEntries: Array<import('../types/domain.js').LedgerEntryRecord>,
 *   totalReceived: number,
 *   totalSpent: number,
 *   totalCount?: number
 * }} params
 * @returns {{ subject: string, fromName: string, html: string, text: string }}
 */
export const buildLedgerEmailPayload = ({
  ledgerEntries,
  totalReceived,
  totalSpent,
  totalCount
}) => {
  const org = getOrgConfig();
  const safeSymbol = escapeHtml(org.currencySymbol);
  const fullCount = typeof totalCount === 'number' ? totalCount : ledgerEntries.length;
  const isTruncated = fullCount > ledgerEntries.length;
  const truncationBannerHtml = isTruncated
    ? `<div style="margin: 0 0 16px; padding: 10px 14px; background: #fffbeb; border: 1px solid #f59e0b; color: #92400e; font-size: 12px; border-radius: 4px;"><strong>Partial Table Notice:</strong> Showing the latest <strong>${ledgerEntries.length}</strong> of <strong>${fullCount}</strong> matching entries. Summary totals above include all ${fullCount} entries.</div>`
    : '';
  const truncationText = isTruncated
    ? `\nNOTE: Table truncated to latest ${ledgerEntries.length} of ${fullCount} matching entries. Totals cover all ${fullCount} entries.`
    : '';
  const rows = ledgerEntries
    .map(
      (e) => `
      <tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(org.formatDateTime(e.timestamp))}</td>
        <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold; color: ${e.actionType === 'RECEIVED' ? '#2e7d32' : '#c62828'};">${escapeHtml(String(e.actionType))}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(e.target)}</td>
        <td style="padding: 8px; border: 1px solid #ddd;">${safeSymbol}${org.formatAmount(e.amount)}</td>
        <td style="padding: 8px; border: 1px solid #ddd; font-family: monospace; font-size: 11px;">${escapeHtml(e.transactionId)}</td>
      </tr>
    `
    )
    .join('');

  const html = renderOfficialEmailHtml({
    title: `${org.shortName} Audit Ledger Report (${org.formatDate(Date.now())})`,
    preheader: `Official ${org.name} audit report. Total entries: ${ledgerEntries.length}.`,
    contentHtml: `
      <h2 style="color: ${escapeHtml(org.primaryColor)}; margin-top: 0; font-size: 20px;">Audit Ledger Report</h2>
      <p style="margin: 4px 0 16px; color: #64748b; font-size: 13px;">Generated on ${escapeHtml(org.formatDateTime(Date.now()))} &bull; Matching entries: <strong>${fullCount}</strong>${isTruncated ? ` (showing latest ${ledgerEntries.length})` : ''}</p>
      ${truncationBannerHtml}
      <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin: 20px 0; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 15px;">
        <tr>
          <td style="padding: 10px; text-align: center;">
            <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Total Received</div>
            <div style="font-size: 20px; font-weight: 800; color: #166534; margin-top: 4px;">${safeSymbol}${org.formatAmount(totalReceived)}</div>
          </td>
          <td style="padding: 10px; text-align: center; border-left: 1px solid #e2e8f0;">
            <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Total Disbursed</div>
            <div style="font-size: 20px; font-weight: 800; color: #991b1b; margin-top: 4px;">${safeSymbol}${org.formatAmount(totalSpent)}</div>
          </td>
          <td style="padding: 10px; text-align: center; border-left: 1px solid #e2e8f0;">
            <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Current Reserve</div>
            <div style="font-size: 20px; font-weight: 800; color: #1e40af; margin-top: 4px;">${safeSymbol}${org.formatAmount(totalReceived - totalSpent)}</div>
          </td>
        </tr>
      </table>
      <div style="overflow-x: auto; margin-top: 20px;">
        <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
          <thead>
            <tr style="background-color: ${escapeHtml(org.primaryColor)}; color: #ffffff; text-align: left;">
              <th style="padding: 10px; border: 1px solid #e2e8f0;">Date</th>
              <th style="padding: 10px; border: 1px solid #e2e8f0;">Action</th>
              <th style="padding: 10px; border: 1px solid #e2e8f0;">Target</th>
              <th style="padding: 10px; border: 1px solid #e2e8f0;">Amount</th>
              <th style="padding: 10px; border: 1px solid #e2e8f0;">Txn ID</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="5" style="padding: 15px; text-align: center; color: #888;">No ledger entries found.</td></tr>'}
          </tbody>
        </table>
      </div>
    `,
    footerNote: `${escapeHtml(org.shortName)} Governance System &bull; Verified Ledger`
  });

  return {
    subject: `${org.shortName} Audit Ledger Report (${org.formatDate(Date.now())})`,
    fromName: `${org.shortName} Governance`,
    html,
    text: `${org.shortName} Audit Ledger Report generated on ${org.formatDateTime(Date.now())}.\nTotal matching records: ${fullCount} (included rows: ${ledgerEntries.length})${truncationText}\nTotal Received: ${org.currency} ${totalReceived}\nTotal Disbursed: ${org.currency} ${totalSpent}\nCurrent Reserve: ${org.currency} ${totalReceived - totalSpent}.`
  };
};

export const collectCustomerExport = async (maxRows = 5000) => {
  const org = getOrgConfig();
  const [donations, ledger, transfers, aidRequests, reserve, auditLogs, agents] = await Promise.all(
    [
      Donation.find().sort({ createdAt: -1 }).limit(maxRows).select('-__v').lean(),
      Ledger.find().sort({ timestamp: -1 }).limit(maxRows).select('-__v').lean(),
      TransferAid.find().sort({ date: -1 }).limit(maxRows).select('-__v').lean(),
      AidRequest.find().sort({ createdAt: -1 }).limit(maxRows).select('-__v').lean(),
      TreasuryReserve.find().select('-__v').lean(),
      AuditLog.find().sort({ seq: -1 }).limit(maxRows).select('-__v').lean(),
      AuthorizedAgent.find()
        .limit(maxRows)
        .select(
          '-password -totpSecretEncrypted -lastUsedTotpStep -totpRecoveryCodeHashes -webauthnChallenge -__v'
        )
        .lean()
    ]
  );

  const safeTransfers = transfers.map((t) => ({
    ...t,
    accountNumber: t.accountNumberLast4
      ? `****${t.accountNumberLast4}`
      : isEncryptedField(t.accountNumber)
        ? '****'
        : maskAccountNumber(t.accountNumber)
  }));

  return {
    org,
    auditCounts: {
      donations: donations.length,
      ledger: ledger.length,
      transfers: safeTransfers.length,
      aidRequests: aidRequests.length
    },
    payload: {
      exportedAt: new Date().toISOString(),
      organization: org.name,
      currency: org.currency,
      cappedAtPerCollection: maxRows,
      data: {
        donations,
        ledger,
        transfers: safeTransfers,
        aidRequests,
        treasuryReserve: reserve,
        auditLogs,
        authorizedAgents: agents
      }
    }
  };
};
