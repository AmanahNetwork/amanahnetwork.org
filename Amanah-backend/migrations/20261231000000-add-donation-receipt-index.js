/**
 * Adds sparse index on donations.receipt to speed up create-order Idempotency-Key replay lookups.
 * Safe and idempotent to run multiple times.
 */
export async function up(db) {
  await db.collection('donations').createIndex({ receipt: 1 }, { sparse: true, name: 'receipt_1' });
}

export async function down(db) {
  const indexes = await db.collection('donations').indexes();
  if (indexes.some((idx) => idx.name === 'receipt_1')) {
    await db.collection('donations').dropIndex('receipt_1');
  }
}
