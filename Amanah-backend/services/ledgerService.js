import Ledger from '../models/Ledger.js';
import { toMinorUnits } from '../utils/money.js';

const hasValidFields = (actionType, target, numericAmount, transactionId) =>
  Boolean(
    actionType && target && transactionId && Number.isFinite(numericAmount) && numericAmount > 0
  );

const isInActiveTransaction = (session) => Boolean(session && session.inTransaction());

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
    if (err?.code === 11000 && !isInActiveTransaction(session)) {
      return Ledger.findOne({ actionType, transactionId: normalizedTxId });
    }
    throw err;
  }
}
