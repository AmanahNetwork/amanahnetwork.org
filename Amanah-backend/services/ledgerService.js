import Ledger from '../models/Ledger.js';
import { toMinorUnits } from '../utils/money.js';

export async function createLedgerEntry(actionType, target, amount, transactionId, session = null) {
  const numericAmount = Number(amount);
  if (!actionType || !target || !Number.isFinite(numericAmount) || numericAmount <= 0 || !transactionId) {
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
    if (err?.code === 11000) {
      // Inside an active MongoDB transaction, duplicate-key errors abort the server txn —
      // rethrow immediately so callers roll back reserve updates instead of throwing code 251.
      if (session && session.inTransaction()) {
        throw err;
      }
      return await Ledger.findOne({ actionType, transactionId: normalizedTxId });
    }
    throw err;
  }
}