import Ledger from '../models/Ledger.js';
import { toMinorUnits } from '../utils/money.js';

/**
 * @param {string} actionType
 * @param {string} target
 * @param {number} numericAmount
 * @param {unknown} transactionId
 * @returns {boolean}
 */
const hasValidFields = (actionType, target, numericAmount, transactionId) =>
  Boolean(
    actionType && target && transactionId && Number.isFinite(numericAmount) && numericAmount > 0
  );

/**
 * @param {import('mongoose').ClientSession | null | undefined} session
 * @returns {boolean}
 */
const isInActiveTransaction = (session) => Boolean(session && session.inTransaction());

/**
 * @param {import('../types/domain.js').LedgerActionType} actionType
 * @param {string} target
 * @param {number | string} amount
 * @param {unknown} transactionId
 * @param {import('mongoose').ClientSession | null} [session]
 */
export async function createLedgerEntry(actionType, target, amount, transactionId, session = null) {
  const numericAmount = Number(amount);
  if (!hasValidFields(actionType, target, numericAmount, transactionId)) {
    throw new Error('Ledger Save Failed: Missing or invalid required ledger fields.');
  }

  const normalizedTxId = String(transactionId);
  try {
    const entry = new Ledger({
      actionType,
      target,
      amount: numericAmount,
      amountMinor: toMinorUnits(numericAmount),
      transactionId: normalizedTxId,
      timestamp: new Date()
    });
    return await entry.save(session ? { session } : undefined);
  } catch (err) {
    const code = /** @type {{ code?: unknown } | null} */ (err)?.code;
    if (code === 11000 && !isInActiveTransaction(session)) {
      return Ledger.findOne({ actionType, transactionId: normalizedTxId });
    }
    throw err;
  }
}
