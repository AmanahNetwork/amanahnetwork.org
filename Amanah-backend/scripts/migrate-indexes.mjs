/**
 * Manual index migration script.
 * Safe by default: runs in DRY-RUN mode unless --apply is passed.
 * Always test against a staging/copy database BEFORE production.
 *
 * Usage:
 *   node scripts/migrate-indexes.mjs           # dry-run + duplicate check
 *   node scripts/migrate-indexes.mjs --apply   # create indexes if zero duplicates
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import AidRequest from '../models/AidRequest.js';
import AuditLog from '../models/AuditLog.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import ConsentRecord from '../models/ConsentRecord.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import OtpVerification from '../models/OtpVerification.js';
import PrivacyRequest from '../models/PrivacyRequest.js';
import ReconciliationRun from '../models/ReconciliationRun.js';
import TransferAid from '../models/TransferAid.js';
import WebhookEvent from '../models/WebhookEvent.js';

const apply = process.argv.includes('--apply');

const UNIQUE_CHECKS = [
  { name: 'authorizedagents.email', model: AuthorizedAgent, groupKey: '$email' },
  { name: 'donations.paymentId', model: Donation, groupKey: '$paymentId' },
  { name: 'ledgers.(actionType,transactionId)', model: Ledger, groupKey: { actionType: '$actionType', transactionId: '$transactionId' } },
  { name: 'otpverifications.email', model: OtpVerification, groupKey: '$email' },
  { name: 'transferaids.idempotencyKey', model: TransferAid, groupKey: '$idempotencyKey' },
  { name: 'webhookevents.(eventId,provider)', model: WebhookEvent, groupKey: { eventId: '$eventId', provider: '$provider' } }
];

const MODELS = [AuthorizedAgent, ConsentRecord, Donation, Ledger, OtpVerification, PrivacyRequest, ReconciliationRun, TransferAid, AidRequest, AuditLog, WebhookEvent];

const run = async () => {
  const mongoUri = (process.env.MONGO_URI || '').trim();
  if (!mongoUri) {
    throw new Error('MONGO_URI is required.');
  }

  await mongoose.connect(mongoUri, { autoIndex: false, serverSelectionTimeoutMS: 15000 });
  console.log(`Connected. Mode: ${apply ? 'APPLY' : 'DRY-RUN'}`);

  let hasDuplicates = false;
  for (const check of UNIQUE_CHECKS) {
    const dups = await check.model.aggregate([
      { $group: { _id: check.groupKey, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 5 }
    ]);
    if (dups.length > 0) {
      hasDuplicates = true;
      console.error(`[DUPLICATE FOUND] ${check.name}: ${dups.length}+ duplicate group(s). Resolve before creating unique index.`);
    } else {
      console.log(`[OK] ${check.name}: 0 duplicates`);
    }
  }

  if (hasDuplicates) {
    console.error('Aborting index creation due to existing duplicate documents.');
    process.exitCode = 1;
    return;
  }

  if (!apply) {
    console.log('Dry-run complete. Re-run with --apply to create declared indexes.');
    return;
  }

  for (const model of MODELS) {
    await model.createIndexes();
    console.log(`[INDEXED] ${model.modelName}`);
  }
  console.log('All indexes created successfully.');
};

run()
  .catch((err) => {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  });
