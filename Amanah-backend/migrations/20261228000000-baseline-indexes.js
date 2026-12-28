/**
 * Baseline versioned migration: creates all required unique indexes idempotently.
 * Always run `node scripts/migrate-indexes.mjs` (dry-run duplicate check) before applying.
 */
export async function up(db) {
  await db.collection('authorizedagents').createIndex({ email: 1 }, { unique: true });
  await db.collection('donations').createIndex({ paymentId: 1 }, { unique: true });
  await db.collection('ledgers').createIndex({ actionType: 1, transactionId: 1 }, { unique: true });
  await db.collection('transferaids').createIndex({ idempotencyKey: 1 }, { unique: true });
  await db.collection('webhookevents').createIndex({ eventId: 1, provider: 1 }, { unique: true });
  await db.collection('auditlogs').createIndex({ seq: 1 }, { unique: true, sparse: true });
  await db.collection('otpverifications').createIndex({ email: 1 }, { unique: true });
  await db.collection('otpverifications').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

export async function down() {
  // Intentionally non-destructive: dropping financial unique indexes risks double-credit/spend.
}
