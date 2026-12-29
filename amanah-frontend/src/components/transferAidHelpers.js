import api from '../api';

const TRANSFER_ENDPOINT = (
  import.meta.env.VITE_SECRET_TRANSFER_PATH || '/api/admin/secure-aid-fund-transfer'
).trim();

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export const emptyTransferForm = () => ({
  orgName: '',
  address: '',
  ciaNumber: '',
  amount: '',
  date: new Date().toISOString().split('T')[0],
  accountNumber: '',
  ifscCode: '',
  email: ''
});

export const createIdempotencyKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;

/** @param {ReturnType<typeof emptyTransferForm>} src */
export const buildNormalizedTransfer = (src) => ({
  orgName: String(src.orgName || '').trim(),
  address: String(src.address || '').trim(),
  ciaNumber: String(src.ciaNumber || '').trim(),
  amount: Number(src.amount),
  date: new Date().toISOString().split('T')[0],
  accountNumber: String(src.accountNumber || '').trim(),
  ifscCode: String(src.ifscCode || '')
    .trim()
    .toUpperCase(),
  email: String(src.email || '')
    .trim()
    .toLowerCase()
});

/**
 * @param {ReturnType<typeof buildNormalizedTransfer>} transferData
 * @param {string} idempotencyKey
 */
export const executeTransferRequest = (transferData, idempotencyKey) =>
  api.post(
    TRANSFER_ENDPOINT,
    { email: transferData.email, idempotencyKey, transferData },
    {
      headers: { 'Idempotency-Key': idempotencyKey }
    }
  );

/**
 * @param {ReturnType<typeof buildNormalizedTransfer>} normalized
 * @returns {string | null}
 */
export function validateTransferData(normalized) {
  if (!normalized.email || !EMAIL_RE.test(normalized.email)) {
    return 'Please enter a valid receiving organization email address.';
  }
  if (
    !normalized.orgName ||
    !normalized.accountNumber ||
    !normalized.ifscCode ||
    !Number.isFinite(normalized.amount) ||
    normalized.amount <= 0
  ) {
    return 'Please fill in all required fields with a valid amount greater than 0.';
  }
  return null;
}

/**
 * @param {unknown} error
 * @param {string} fallback
 * @returns {string}
 */
export function extractApiErrorMessage(error, fallback) {
  const apiErr = /** @type {import('../types/domain').ApiErrorShape} */ (error);
  const errorsList = Array.isArray(apiErr?.response?.data?.errors)
    ? /** @type {Array<{ msg?: string }>} */ (apiErr.response.data.errors)
    : [];
  return errorsList[0]?.msg || apiErr?.response?.data?.error || apiErr?.message || fallback;
}

/**
 * @param {{ data?: { transactionId?: string; payoutMode?: string } } | null | undefined} res
 * @param {boolean} includeManualNote
 * @returns {string}
 */
export function formatTransferSuccessMessage(res, includeManualNote) {
  const txId = res?.data?.transactionId ? ` (Ref: ${res.data.transactionId})` : '';
  const modeNote =
    includeManualNote && res?.data?.payoutMode === 'MANUAL_BOOKKEEPING'
      ? ' Recorded on ledger — complete bank transfer manually if automated payouts are disabled.'
      : '';
  return `Disbursement recorded and confirmation email triggered${txId}.${modeNote}`;
}
