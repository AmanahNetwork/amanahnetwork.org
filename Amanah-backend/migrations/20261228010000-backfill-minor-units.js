/**
 * ADR 0004 Phase 2 — Idempotent backfill of integer minor units (paise/cents).
 * Only writes where the *Minor field is missing or null, so re-runs are safe.
 */
const TARGETS = [
  { collection: 'donations', source: 'amount', target: 'amountMinor' },
  { collection: 'ledgers', source: 'amount', target: 'amountMinor' },
  { collection: 'treasuryreserves', source: 'balance', target: 'balanceMinor' },
  { collection: 'transferaids', source: 'amount', target: 'amountMinor' },
  { collection: 'aidrequests', source: 'amountRequested', target: 'amountRequestedMinor' }
];

const toMinor = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const minor = Math.round(num * 100);
  return Number.isSafeInteger(minor) ? minor : null;
};

export async function up(db) {
  for (const { collection, source, target } of TARGETS) {
    const col = db.collection(collection);
    const cursor = col.find({
      $or: [{ [target]: { $exists: false } }, { [target]: null }]
    });

    const ops = [];
    for await (const doc of cursor) {
      const minor = toMinor(doc[source]);
      if (minor === null) continue;
      ops.push({
        updateOne: {
          filter: { _id: doc._id },
          update: { $set: { [target]: minor } }
        }
      });
      if (ops.length >= 500) {
        await col.bulkWrite(ops);
        ops.length = 0;
      }
    }
    if (ops.length > 0) {
      await col.bulkWrite(ops);
    }
  }
}

export async function down(db) {
  for (const { collection, target } of TARGETS) {
    await db.collection(collection).updateMany({}, { $unset: { [target]: '' } });
  }
}
