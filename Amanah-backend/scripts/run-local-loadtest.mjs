/**
 * Ephemeral local load-test harness (mongodb-memory-server replica set + Express + Razorpay stub + k6).
 * Verifies real-flow latencies AND webhook zero-double-credit DB invariant with $0 cost and zero prod traffic.
 *
 * Usage (from repo root):
 *   node Amanah-backend/scripts/run-local-loadtest.mjs
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SUMMARY_PATH = path.join(REPO_ROOT, 'docs', 'evidence', 'k6-step4-raw.json');

const ephemSecret = () => crypto.randomBytes(24).toString('hex');

async function main() {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const mongoUri = replSet.getUri('amanah_loadtest');

  const jwtSecret = ephemSecret();
  const webhookSecret = ephemSecret();
  const systemAdminId = 'system_master_admin';
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongoUri;
  process.env.JWT_SECRET = jwtSecret;
  process.env.OTP_SECRET = ephemSecret();
  process.env.SYSTEM_ADMIN_ID = systemAdminId;
  process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
  process.env.RAZORPAY_STUB_MODE = 'true';
  process.env.TWO_TIER_RATE_LIMIT = 'true';
  process.env.REQUIRE_VERIFIED_DONOR_TOKEN = 'false';
  process.env.SECRET_TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';

  const { default: app } = await import('../api/server.js');
  const { connectDB } = await import('../config/db.js');
  const { default: Donation } = await import('../models/Donation.js');
  const { default: Ledger } = await import('../models/Ledger.js');
  const { default: WebhookEvent } = await import('../models/WebhookEvent.js');
  const { default: TreasuryReserve } = await import('../models/TreasuryReserve.js');
  const { getOrgConfig } = await import('../config/orgConfig.js');

  await connectDB();
  await Promise.all([
    Donation.syncIndexes(),
    Ledger.syncIndexes(),
    WebhookEvent.syncIndexes(),
    TreasuryReserve.syncIndexes()
  ]);
  await TreasuryReserve.findOneAndUpdate(
    { _id: getOrgConfig().reserveId },
    { $set: { balance: 0, balanceMinor: 0 } },
    { upsert: true }
  );

  const stepUpExp = Math.floor(Date.now() / 1000) + 900;
  const adminToken = jwt.sign(
    { id: systemAdminId, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', stepUpExp },
    jwtSecret,
    { expiresIn: '15m' }
  );
  const vaultToken = jwt.sign(
    { sub: systemAdminId, purpose: 'vault_step_up', authMethod: 'totp' },
    jwtSecret,
    { expiresIn: '15m' }
  );

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 5055;
  const dupPaymentId = `pay_step4_dup_${crypto.randomBytes(4).toString('hex')}`;
  const dupEventId = `evt_step4_dup_${crypto.randomBytes(4).toString('hex')}`;

  try {
    const k6Args = [
      'run',
      '-e', `BASE_URL=http://127.0.0.1:${port}`,
      '-e', 'SCENARIO=all',
      '-e', `WEBHOOK_SECRET=${webhookSecret}`,
      '-e', `DUP_EVENT_ID=${dupEventId}`,
      '-e', `DUP_PAYMENT_ID=${dupPaymentId}`,
      '-e', `ADMIN_TOKEN=${adminToken}`,
      '-e', `VAULT_TOKEN=${vaultToken}`,
      '-e', `SUMMARY_OUT=${SUMMARY_PATH}`,
      path.join(REPO_ROOT, 'loadtests', 'k6-scenarios.js')
    ];
    const k6ExitCode = await new Promise((resolve, reject) => {
      const child = spawn('k6', k6Args, { stdio: 'inherit' });
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? 1));
    });
    const dupCount = await Donation.countDocuments({ paymentId: dupPaymentId });
    const reserve = await TreasuryReserve.findById(getOrgConfig().reserveId).lean();
    console.log(
      `\nDB Invariant Check: dupDonationCount=${dupCount} (expected 1), reserveBalance=${reserve?.balance} (expected 500)`
    );
    if (dupCount !== 1 || Number(reserve?.balance) !== 500) {
      throw new Error(
        `Double-credit invariant failed: count=${dupCount}, reserve=${reserve?.balance}`
      );
    }
    if (k6ExitCode !== 0) {
      process.exitCode = k6ExitCode;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await replSet.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
