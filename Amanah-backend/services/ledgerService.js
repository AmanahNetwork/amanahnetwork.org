import Ledger from '../models/Ledger.js';

export async function createLedgerEntry(actionType, target, amount, transactionId, session = null) {
  if (!actionType || !target || !amount || !transactionId) {
    throw new Error('Ledger Save Failed: Missing required ledger fields.');
  }
  const newEntry = new Ledger({
    actionType,
    target,
    amount,
    transactionId,
    timestamp: new Date()
  });
  return newEntry.save(session ? { session } : undefined);
}
