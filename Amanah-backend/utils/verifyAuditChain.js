import crypto from 'crypto';

export const GENESIS_HASH = 'GENESIS';

export function stableStringify(value) {
    if (value === null || value === undefined || typeof value !== 'object') {
        return JSON.stringify(value ?? null);
    }
    if (value instanceof Date) {
        return JSON.stringify(value.toISOString());
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    }
    const keys = Object.keys(value).sort();
    return `{${keys
        .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
        .join(',')}}`;
}

function normalizeActorId(actorId) {
    return actorId == null ? '' : String(actorId);
}

/**
 * Recompute entryHash using the same canonical fields as AuditLog pre-save.
 */
export function computeAuditEntryHash(entry) {
    const ts = entry.timestamp instanceof Date ? entry.timestamp : new Date(entry.timestamp);
    if (Number.isNaN(ts.getTime())) {
        throw new Error(`Invalid timestamp on audit entry seq=${entry.seq ?? 'unknown'}`);
    }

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

function timingSafeHexEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * Verify an ordered array of AuditLog documents (ascending by seq).
 *
 * @param {Array<object>} logs - AuditLog records sorted by seq ascending
 * @param {object} [options]
 * @param {boolean} [options.allowSequenceGaps=false] - Allow non-contiguous seq jumps (e.g. failed writes)
 * @param {string} [options.genesisHash='GENESIS'] - Expected previousHash for the first record
 */
export function verifyAuditChain(logs, options = {}) {
    const { allowSequenceGaps = false, genesisHash = GENESIS_HASH } = options;
    const errors = [];
    let previousRecord = null;

    for (let i = 0; i < logs.length; i += 1) {
        const entry = logs[i];
        const label = entry?._id ? String(entry._id) : `index:${i}`;

        if (typeof entry?.seq !== 'number' || !Number.isInteger(entry.seq) || entry.seq <= 0) {
            errors.push({
                code: 'INVALID_SEQ',
                seq: entry?.seq ?? null,
                id: label,
                message: 'Audit log entry must have a positive integer seq.'
            });
        }

        if (i === 0) {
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

        let expectedHash = null;
        try {
            expectedHash = computeAuditEntryHash(entry);
        } catch (err) {
            errors.push({
                code: 'HASH_INPUT_ERROR',
                seq: entry.seq,
                id: label,
                message: err.message
            });
        }

        if (expectedHash && !timingSafeHexEqual(entry.entryHash, expectedHash)) {
            errors.push({
                code: 'ENTRY_HASH_MISMATCH',
                seq: entry.seq,
                id: label,
                expected: expectedHash,
                actual: entry.entryHash,
                message: 'Stored entryHash does not match recomputed SHA-256 digest.'
            });
        }

        previousRecord = entry;
    }

    return {
        valid: errors.length === 0,
        checkedCount: logs.length,
        errors
    };
}