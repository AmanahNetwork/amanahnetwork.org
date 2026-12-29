/**
 * Single-command customer environment bootstrap script (per-customer deployment model).
 *
 * Usage:
 *   node scripts/bootstrap-customer.mjs --email admin@customer.org --name "Primary Admin" [--apply-indexes]
 *
 * Reads configuration from environment variables (never hardcodes secrets or prints existing keys).
 */
import 'dotenv/config';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { validateStartupEnv } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { connectDB } from '../config/db.js';
import AidRequest from '../models/AidRequest.js';
import AuditLog from '../models/AuditLog.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import OtpVerification from '../models/OtpVerification.js';
import ReconciliationRun from '../models/ReconciliationRun.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import WebhookEvent from '../models/WebhookEvent.js';
import { enrollAgentTotp } from '../services/totpEnrollmentService.js';

const getArg = (flag) => {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return '';
  return String(process.argv[idx + 1]).trim();
};

const applyIndexes = process.argv.includes('--apply-indexes');
const adminEmail = getArg('--email').toLowerCase();
const adminName = getArg('--name') || 'Primary Admin';
const hasProvidedPassword = Boolean((process.env.BOOTSTRAP_ADMIN_PASSWORD || '').trim());
const generatedTempPassword = hasProvidedPassword
  ? null
  : `Init!${crypto.randomBytes(12).toString('base64url')}`;
const initialPassword = hasProvidedPassword
  ? (process.env.BOOTSTRAP_ADMIN_PASSWORD || '').trim()
  : generatedTempPassword;

const MODELS = [
  AuthorizedAgent,
  Donation,
  Ledger,
  OtpVerification,
  ReconciliationRun,
  TransferAid,
  AidRequest,
  AuditLog,
  WebhookEvent
];

const ensureIndexesIfRequested = async (shouldApply) => {
  if (!shouldApply) {
    console.log('[2/4] Skipped index creation (pass --apply-indexes on a fresh customer DB).');
    return;
  }
  for (const model of MODELS) {
    await model.createIndexes();
    console.log(`  - Indexed ${model.modelName}`);
  }
  console.log('[2/4] Indexes created.');
};

const ensureInitialAdmin = async () => {
  const existingAgent = await AuthorizedAgent.findOne({ email: adminEmail });
  if (existingAgent) return false;
  await AuthorizedAgent.create({
    name: adminName,
    email: adminEmail,
    password: initialPassword,
    permissions: ['TRANSFER'],
    isVerified: true
  });
  return true;
};

const printBootstrapCredentials = (created, enrolled) => {
  const action = created ? 'created' : 'updated';
  console.log(`[4/4] First admin "${adminEmail}" ${action} with TOTP MFA enabled.`);
  if (created && generatedTempPassword) {
    console.log('\n--- SAVE ONCE (do not commit or share in chat) ---');
    console.log(`Temporary Password: ${generatedTempPassword}`);
  } else if (created) {
    console.log('\n--- SAVE ONCE (do not commit or share in chat) ---');
    console.log('Initial password applied from BOOTSTRAP_ADMIN_PASSWORD (not printed).');
  }
  console.log(`TOTP Base32 Secret: ${enrolled.secretBase32}`);
  console.log(`TOTP URI: ${enrolled.otpauthUri}`);
  console.log('--------------------------------------------------');
  console.log('Rotate the temporary password immediately after first login.');
};

const readInitialTreasuryBalance = () =>
  Number(process.env.INITIAL_TREASURY_BALANCE || process.env.INITIAL_TREASURY_BALANCE_INR || 0);

const run = async () => {
  if (!adminEmail || !adminEmail.includes('@')) {
    throw new Error('Pass --email <admin-email> to bootstrap the first administrator.');
  }

  validateStartupEnv();
  const org = getOrgConfig();
  await connectDB();

  console.log(`[1/4] Connected to MongoDB for org: ${org.name} (${org.currency})`);
  await ensureIndexesIfRequested(applyIndexes);

  await TreasuryReserve.updateOne(
    { _id: org.reserveId },
    {
      $setOnInsert: {
        currency: org.currency,
        balance: readInitialTreasuryBalance(),
        updatedBy: 'bootstrap_customer'
      }
    },
    { upsert: true }
  );
  console.log(`[3/4] TreasuryReserve "${org.reserveId}" ready (currency=${org.currency}).`);

  const created = await ensureInitialAdmin();
  const enrolled = await enrollAgentTotp({
    email: adminEmail,
    issuer: org.totpIssuer
  });
  printBootstrapCredentials(created, enrolled);
};

run()
  .catch((err) => {
    console.error('Customer bootstrap failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  });
