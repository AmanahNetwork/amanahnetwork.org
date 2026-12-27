/**
 * Customer data export script (for audits, portability, and offboarding).
 * Excludes password hashes, TOTP secrets, and masks bank account numbers by default.
 *
 * Usage:
 *   node scripts/export-customer-data.mjs --out ./exports/customer-2026-12-27
 *   node scripts/export-customer-data.mjs --out ./exports/customer --include-raw-bank   # offboarding handover only
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import AidRequest from '../models/AidRequest.js';
import AuditLog from '../models/AuditLog.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { maskAccountNumber } from '../utils/security.js';

const getArg = (flag) => {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return '';
  return String(process.argv[idx + 1]).trim();
};

const includeRawBank = process.argv.includes('--include-raw-bank');
const outDir = path.resolve(getArg('--out') || `./export-${Date.now()}`);

const run = async () => {
  await connectDB();
  fs.mkdirSync(outDir, { recursive: true });
  const org = getOrgConfig();

  const [donations, ledger, transfers, aidRequests, reserve, auditLogs, agents] = await Promise.all([
    Donation.find().sort({ createdAt: 1 }).select('-__v').lean(),
    Ledger.find().sort({ timestamp: 1 }).select('-__v').lean(),
    TransferAid.find().sort({ date: 1 }).select('-__v').lean(),
    AidRequest.find().sort({ createdAt: 1 }).select('-__v').lean(),
    TreasuryReserve.find().select('-__v').lean(),
    AuditLog.find().sort({ seq: 1 }).select('-__v').lean(),
    AuthorizedAgent.find()
      .select('-password -totpSecretEncrypted -lastUsedTotpStep -webauthnChallenge -__v')
      .lean()
  ]);

  const safeTransfers = transfers.map((t) => ({
    ...t,
    accountNumber: includeRawBank ? t.accountNumber : maskAccountNumber(t.accountNumber)
  }));

  const manifest = {
    exportedAt: new Date().toISOString(),
    organization: org.name,
    currency: org.currency,
    includeRawBank,
    counts: {
      donations: donations.length,
      ledger: ledger.length,
      transfers: safeTransfers.length,
      aidRequests: aidRequests.length,
      reserve: reserve.length,
      auditLogs: auditLogs.length,
      agents: agents.length
    }
  };

  const files = {
    'manifest.json': manifest,
    'donations.json': donations,
    'ledger.json': ledger,
    'transfers.json': safeTransfers,
    'aid-requests.json': aidRequests,
    'treasury-reserve.json': reserve,
    'audit-logs.json': auditLogs,
    'authorized-agents.json': agents
  };

  for (const [filename, payload] of Object.entries(files)) {
    fs.writeFileSync(path.join(outDir, filename), JSON.stringify(payload, null, 2), 'utf8');
  }

  console.log(`Export complete: ${outDir}`);
  console.log(JSON.stringify(manifest.counts));
};

run()
  .catch((err) => {
    console.error('Data export failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  });
