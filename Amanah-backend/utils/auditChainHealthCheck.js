import AuditLog from '../models/AuditLog.js';
import { computeAuditEntryHash, GENESIS_HASH } from './verifyAuditChain.js';
import crypto from 'crypto';

const timingSafeHexEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
};

/**
 * Stream-verify AuditLog entries in batches to avoid loading the entire collection into memory.
 */
export async function auditChainHealthCheck({ allowSequenceGaps = false, genesisHash = GENESIS_HASH } = {}) {
  const errors = [];
  let checkedCount = 0;
  let previousRecord = null;

  const cursor = AuditLog.find({ seq: { $exists: true, $ne: null } })
    .sort({ seq: 1 })
    .lean()
    .cursor({ batchSize: 200 });

  for await (const entry of cursor) {
    const label = entry?._id ? String(entry._id) : `index:${checkedCount}`;

    if (typeof entry?.seq !== 'number' || !Number.isInteger(entry.seq) || entry.seq <= 0) {
      errors.push({
        code: 'INVALID_SEQ',
        seq: entry?.seq ?? null,
        id: label,
        message: 'Audit log entry must have a positive integer seq.'
      });
    }

    if (checkedCount === 0) {
      if (entry.previousHash !== genesisHash) {
        errors.push({
          code: 'GENESIS_MISMATCH',
          seq: entry.seq,
          id: label,
          expected: genesisHash,
          actual: entry.previousHash,
          message: 'First audit record does not link to expected genesis hash.'
        });
      }
    } else {
      const expectedPrevSeq = previousRecord.seq + 1;
      if (!allowSequenceGaps && entry.seq !== expectedPrevSeq) {
        errors.push({
          code: 'SEQ_GAP_OR_DUPLICATE',
          seq: entry.seq,
          id: label,
          expectedSeq: expectedPrevSeq,
          actualSeq: entry.seq,
          message: `Sequence discontinuity: expected ${expectedPrevSeq}, got ${entry.seq}.`
        });
      } else if (entry.seq <= previousRecord.seq) {
        errors.push({
          code: 'SEQ_NOT_MONOTONIC',
          seq: entry.seq,
          id: label,
          previousSeq: previousRecord.seq,
          message: `Sequence ${entry.seq} is not greater than previous ${previousRecord.seq}.`
        });
      }

      if (entry.previousHash !== previousRecord.entryHash) {
        errors.push({
          code: 'CHAIN_BREAK',
          seq: entry.seq,
          id: label,
          expected: previousRecord.entryHash,
          actual: entry.previousHash,
          message: `previousHash does not match entryHash of seq ${previousRecord.seq}.`
        });
      }
    }

    try {
      const expectedHash = computeAuditEntryHash(entry);
      if (!timingSafeHexEqual(entry.entryHash, expectedHash)) {
        errors.push({
          code: 'ENTRY_HASH_MISMATCH',
          seq: entry.seq,
          id: label,
          expected: expectedHash,
          actual: entry.entryHash,
          message: 'Stored entryHash does not match recomputed SHA-256 digest.'
        });
      }
    } catch (err) {
      errors.push({
        code: 'HASH_INPUT_ERROR',
        seq: entry.seq,
        id: label,
        message: err.message
      });
    }

    previousRecord = entry;
    checkedCount += 1;
  }

  return {
    valid: errors.length === 0,
    checkedCount,
    errors
  };
}
