import crypto from 'crypto';

export const GENESIS_HASH = 'GENESIS';

/**
 * @typedef {{
 *   _id?: unknown,
 *   seq?: number | null,
 *   action?: string,
 *   actorId?: unknown,
 *   status?: string,
 *   timestamp?: Date | string | number,
 *   details?: unknown,
 *   previousHash?: string | null,
 *   entryHash?: string | null
 * }} AuditLogEntry
 *
 * @typedef {{
 *   code: string,
 *   seq: number | null | undefined,
 *   id: string,
 *   message: string,
 *   expectedSeq?: number,
 *   actualSeq?: number | null | undefined,
 *   previousSeq?: number | null | undefined,
 *   expected?: string | null | undefined,
 *   actual?: string | null | undefined
 * }} AuditChainError
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
export function stableStringify(value) {
  if (value === null || value === undefined || typeof value !== 'object')
    return JSON.stringify(value ?? null);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const record = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

/**
 * @param {unknown} actorId
 * @returns {string}
 */
const normalizeActorId = (actorId) => (actorId == null ? '' : String(actorId));

/**
 * @param {AuditLogEntry} entry
 * @returns {string}
 */
export function computeAuditEntryHash(entry) {
  const ts = entry.timestamp instanceof Date ? entry.timestamp : new Date(entry.timestamp ?? NaN);
  if (Number.isNaN(ts.getTime()))
    throw new Error(`Invalid timestamp on audit entry seq=${entry.seq ?? 'unknown'}`);
  const content = [
    entry.seq ?? '',
    entry.action,
    normalizeActorId(entry.actorId),
    entry.status,
    ts.toISOString(),
    stableStringify(entry.details ?? {}),
    entry.previousHash || GENESIS_HASH
  ].join('|');
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
const timingSafeHexEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
};

/**
 * @param {{
 *   entry: AuditLogEntry,
 *   label: string,
 *   previousRecord: AuditLogEntry | null,
 *   allowSequenceGaps: boolean,
 *   errors: AuditChainError[]
 * }} params
 */
const checkSequenceOrder = ({ entry, label, previousRecord, allowSequenceGaps, errors }) => {
  const prevSeq = previousRecord?.seq ?? 0;
  const entrySeq = entry.seq ?? 0;
  const expectedPrevSeq = prevSeq + 1;
  if (!allowSequenceGaps && entry.seq !== expectedPrevSeq) {
    errors.push({
      code: 'SEQ_GAP_OR_DUPLICATE',
      seq: entry.seq,
      id: label,
      expectedSeq: expectedPrevSeq,
      actualSeq: entry.seq,
      message: `Sequence discontinuity: expected ${expectedPrevSeq}, got ${entry.seq}.`
    });
  } else if (entrySeq <= prevSeq) {
    errors.push({
      code: 'SEQ_NOT_MONOTONIC',
      seq: entry.seq,
      id: label,
      previousSeq: previousRecord?.seq,
      message: `Sequence ${entry.seq} is not greater than previous ${previousRecord?.seq}.`
    });
  }
};

/**
 * @param {{
 *   entry: AuditLogEntry,
 *   label: string,
 *   previousRecord: AuditLogEntry | null,
 *   errors: AuditChainError[]
 * }} params
 */
const checkPreviousHashLink = ({ entry, label, previousRecord, errors }) => {
  if (entry.previousHash !== previousRecord?.entryHash) {
    errors.push({
      code: 'CHAIN_BREAK',
      seq: entry.seq,
      id: label,
      expected: previousRecord?.entryHash,
      actual: entry.previousHash,
      message: `previousHash does not match entryHash of seq ${previousRecord?.seq}.`
    });
  }
};

/**
 * @param {{
 *   entry: AuditLogEntry,
 *   label: string,
 *   previousRecord: AuditLogEntry | null,
 *   allowSequenceGaps: boolean,
 *   errors: AuditChainError[]
 * }} params
 */
const checkSequence = ({ entry, label, previousRecord, allowSequenceGaps, errors }) => {
  checkSequenceOrder({ entry, label, previousRecord, allowSequenceGaps, errors });
  checkPreviousHashLink({ entry, label, previousRecord, errors });
};

/**
 * @param {AuditLogEntry} entry
 * @param {string} label
 * @param {AuditChainError[]} errors
 */
const checkEntryHash = (entry, label, errors) => {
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
      message: err instanceof Error ? err.message : String(err)
    });
  }
};

/**
 * @param {AuditLogEntry} entry
 * @param {string} label
 * @param {string} genesisHash
 * @param {AuditChainError[]} errors
 */
const checkFirstEntry = (entry, label, genesisHash, errors) => {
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
};

/**
 * @param {{
 *   entry: AuditLogEntry,
 *   index: number,
 *   previousRecord: AuditLogEntry | null,
 *   allowSequenceGaps: boolean,
 *   genesisHash: string,
 *   errors: AuditChainError[]
 * }} params
 */
export function validateAuditEntry({
  entry,
  index,
  previousRecord,
  allowSequenceGaps,
  genesisHash,
  errors
}) {
  const label = entry?._id ? String(entry._id) : `index:${index}`;
  if (typeof entry?.seq !== 'number' || !Number.isInteger(entry.seq) || entry.seq <= 0) {
    errors.push({
      code: 'INVALID_SEQ',
      seq: entry?.seq ?? null,
      id: label,
      message: 'Audit log entry must have a positive integer seq.'
    });
  }
  if (index === 0) {
    checkFirstEntry(entry, label, genesisHash, errors);
  } else {
    checkSequence({ entry, label, previousRecord, allowSequenceGaps, errors });
  }
  checkEntryHash(entry, label, errors);
}

/**
 * @param {AuditLogEntry[]} logs
 * @param {{ allowSequenceGaps?: boolean, genesisHash?: string }} [options]
 */
export function verifyAuditChain(logs, options = {}) {
  const { allowSequenceGaps = false, genesisHash = GENESIS_HASH } = options;
  /** @type {AuditChainError[]} */
  const errors = [];
  /** @type {AuditLogEntry | null} */
  let previousRecord = null;
  for (let i = 0; i < logs.length; i += 1) {
    validateAuditEntry({
      entry: logs[i],
      index: i,
      previousRecord,
      allowSequenceGaps,
      genesisHash,
      errors
    });
    previousRecord = logs[i];
  }
  return { valid: errors.length === 0, checkedCount: logs.length, errors };
}
