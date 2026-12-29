import AuditLog from '../models/AuditLog.js';
import { GENESIS_HASH, validateAuditEntry } from './verifyAuditChain.js';

/**
 * Stream-verify AuditLog entries in batches to avoid loading the entire collection into memory.
 */
export async function auditChainHealthCheck({
  allowSequenceGaps = false,
  genesisHash = GENESIS_HASH
} = {}) {
  /** @type {Array<import('./verifyAuditChain.js').AuditChainError>} */
  const errors = [];
  let checkedCount = 0;
  /** @type {import('./verifyAuditChain.js').AuditLogEntry | null} */
  let previousRecord = null;

  const cursor = AuditLog.find({ seq: { $exists: true, $ne: null } })
    .sort({ seq: 1 })
    .lean()
    .cursor({ batchSize: 200 });

  for await (const entry of cursor) {
    validateAuditEntry({
      entry,
      index: checkedCount,
      previousRecord,
      allowSequenceGaps,
      genesisHash,
      errors
    });
    previousRecord = entry;
    checkedCount += 1;
  }

  return { valid: errors.length === 0, checkedCount, errors };
}
