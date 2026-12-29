import mongoose from 'mongoose';

/**
 * Critical unique indexes that prevent double-credit, double-spend,
 * duplicate webhook handling, duplicate accounts, and audit-seq collisions.
 */
const REQUIRED_UNIQUE_INDEXES = [
  { collection: 'authorizedagents', keys: { email: 1 } },
  { collection: 'donations', keys: { paymentId: 1 } },
  { collection: 'ledgers', keys: { actionType: 1, transactionId: 1 } },
  { collection: 'transferaids', keys: { idempotencyKey: 1 } },
  { collection: 'webhookevents', keys: { eventId: 1, provider: 1 } },
  { collection: 'auditlogs', keys: { seq: 1 } },
  { collection: 'otpverifications', keys: { email: 1 } }
];

/**
 * @param {Record<string, unknown> | undefined} actualKeys
 * @param {Record<string, unknown>} expectedKeys
 * @returns {boolean}
 */
const sameKeySpec = (actualKeys, expectedKeys) => {
  const aEntries = Object.entries(actualKeys || {});
  const eEntries = Object.entries(expectedKeys || {});
  if (aEntries.length !== eEntries.length) return false;
  return eEntries.every(([k, v]) => actualKeys?.[k] === v);
};

export async function verifyRequiredUniqueIndexes(db = mongoose.connection.db) {
  if (!db) {
    return {
      ok: false,
      missing: REQUIRED_UNIQUE_INDEXES.map(
        (r) => `${r.collection}:${Object.keys(r.keys).join('+')}`
      )
    };
  }

  const missing = [];
  for (const reqIdx of REQUIRED_UNIQUE_INDEXES) {
    try {
      const indexes = await db.collection(reqIdx.collection).indexes();
      const found = indexes.some((idx) => Boolean(idx.unique) && sameKeySpec(idx.key, reqIdx.keys));
      if (!found) {
        missing.push(`${reqIdx.collection}:${Object.keys(reqIdx.keys).join('+')}`);
      }
    } catch {
      missing.push(`${reqIdx.collection}:${Object.keys(reqIdx.keys).join('+')}`);
    }
  }

  return { ok: missing.length === 0, missing };
}
