import Ledger from '../models/Ledger.js';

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
      transactionId: normalizedTxId,
      timestamp: new Date()
    });
    return await entry.save(session ? { session } : undefined);
  } catch (err) {
    if (err?.code === 11000) {
      const query = Ledger.findOne({ actionType, transactionId: normalizedTxId });
      if (session) query.session(session);
      return await query;
    }
    throw err;
  }
}