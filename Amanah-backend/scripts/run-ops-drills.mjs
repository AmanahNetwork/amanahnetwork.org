/**
 * Ephemeral local operations drills (Step 7 v2):
 * 1. Timed backup & restore drill against mongodb-memory-server replica set (never touches prod).
 * 2. Timed PII encryption key-rotation drill (enc:v1 -> enc:v2:k1 -> enc:v2:k2, ephemeral keys).
 *
 * Usage:
 *   node Amanah-backend/scripts/run-ops-drills.mjs
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
  decryptField,
  encryptField,
  rotateEncryptedField
} from '../utils/fieldEncryption.js';
import { computeAuditEntryHash, GENESIS_HASH, verifyAuditChain } from '../utils/verifyAuditChain.js';

async function runRestoreDrill() {
  const start = Date.now();
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const uri = replSet.getUri('amanah_restore_drill');
  try {
    await mongoose.connect(uri);
    const { default: Donation } = await import('../models/Donation.js');
    const { default: Ledger } = await import('../models/Ledger.js');
    const { default: TreasuryReserve } = await import('../models/TreasuryReserve.js');
    const { default: AuditLog } = await import('../models/AuditLog.js');

    const now = new Date();
    await Donation.create({
      donorEmail: 'drill@example.org',
      donorName: 'Drill Donor',
      mobileNumber: '9845123764',
      amount: 1000,
      amountMinor: 100000,
      currency: 'INR',
      projectTitle: 'Restore Drill',
      orderId: 'order_drill_1',
      paymentId: 'pay_drill_1',
      status: 'SUCCESS'
    });
    await Ledger.create({
      actionType: 'RECEIVED',
      target: 'Drill Donor',
      amount: 1000,
      amountMinor: 100000,
      transactionId: 'pay_drill_1',
      timestamp: now
    });
    await TreasuryReserve.create({ _id: 'drill_reserve', balance: 1000, balanceMinor: 100000 });
    const baseEntry = {
      seq: 1,
      action: 'DRILL_EVENT',
      actorId: 'drill_system',
      status: 'SUCCESS',
      timestamp: now,
      details: { amount: 1000 },
      previousHash: GENESIS_HASH
    };
    const entryHash = computeAuditEntryHash(baseEntry);
    await AuditLog.create({ ...baseEntry, entryHash });

    // Backup snapshot (in-memory JSON export)
    const snapshot = {
      donations: await Donation.find().lean(),
      ledger: await Ledger.find().lean(),
      reserve: await TreasuryReserve.find().lean(),
      audits: await AuditLog.find().lean()
    };

    // Simulate wipe & restore
    const restoreStart = Date.now();
    await Promise.all([
      Donation.deleteMany({}),
      Ledger.deleteMany({}),
      TreasuryReserve.deleteMany({}),
      AuditLog.deleteMany({})
    ]);
    await Donation.insertMany(snapshot.donations);
    await Ledger.insertMany(snapshot.ledger);
    await TreasuryReserve.insertMany(snapshot.reserve);
    await AuditLog.insertMany(snapshot.audits);
    const restoreMs = Date.now() - restoreStart;

    const restoredReserve = await TreasuryReserve.findById('drill_reserve').lean();
    const restoredAudits = await AuditLog.find().sort({ seq: 1 }).lean();
    const chain = verifyAuditChain(restoredAudits);
    if (!chain.valid || restoredReserve?.balance !== 1000) {
      throw new Error(`Restore drill verification failed: chain=${chain.valid}, bal=${restoredReserve?.balance}`);
    }
    return {
      ok: true,
      totalMs: Date.now() - start,
      restoreMs,
      docsRestored:
        snapshot.donations.length +
        snapshot.ledger.length +
        snapshot.reserve.length +
        snapshot.audits.length,
      auditChainValid: chain.valid
    };
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
}

function runRotationDrill() {
  const start = Date.now();
  const legacyKey = crypto.randomBytes(32).toString('hex');
  const k1 = crypto.randomBytes(32).toString('hex');
  const k2 = crypto.randomBytes(32).toString('hex');
  const samples = ['1111222233334444', '5555666677778888', '9999000011112222'];

  process.env.MFA_ENCRYPTION_KEY = legacyKey;
  delete process.env.PII_ENCRYPTION_KEYS_JSON;
  delete process.env.PII_ENCRYPTION_ACTIVE_KID;
  const v1Ciphertexts = samples.map((s) => encryptField(s));

  // Enable key ring with k1 + k2, active kid = k2
  process.env.PII_ENCRYPTION_KEYS_JSON = JSON.stringify({ k1, k2 });
  process.env.PII_ENCRYPTION_ACTIVE_KID = 'k2';
  const k1Sample = encryptField(samples[0], { kid: 'k1' });
  const rotated = [...v1Ciphertexts, k1Sample].map((c) => rotateEncryptedField(c, 'k2'));

  // Drop legacy & k1 keys to prove rotated records depend only on k2
  delete process.env.MFA_ENCRYPTION_KEY;
  process.env.PII_ENCRYPTION_KEYS_JSON = JSON.stringify({ k2 });
  const decrypted = rotated.map((c) => decryptField(c));
  const expected = [...samples, samples[0]];
  const allMatch = expected.every((val, i) => decrypted[i] === val);
  const allV2K2 = rotated.every((c) => c.startsWith('enc:v2:k2:'));
  if (!allMatch || !allV2K2) {
    throw new Error(`Rotation drill failed: allMatch=${allMatch}, allV2K2=${allV2K2}`);
  }
  return { ok: true, elapsedMs: Date.now() - start, recordsRotated: rotated.length, allV2K2 };
}

async function main() {
  const restore = await runRestoreDrill();
  const rotation = runRotationDrill();
  console.log(JSON.stringify({ drillDate: new Date().toISOString(), restore, rotation }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
