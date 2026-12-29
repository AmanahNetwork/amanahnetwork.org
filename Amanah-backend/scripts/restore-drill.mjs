/**
 * Automated local replica-set backup & restore drill (no production data touched).
 *
 * Proves export format, index creation, document-count parity, ledger-vs-reserve
 * invariant, and SHA-256 audit hash-chain survive a clean backup -> restore cycle.
 * For production DR, also run Runbook 5 (Atlas Cloud Backup snapshot restore).
 *
 * Usage:
 *   cd Amanah-backend
 *   node scripts/restore-drill.mjs
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import AidRequest from '../models/AidRequest.js';
import AuditLog from '../models/AuditLog.js';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import ConsentRecord from '../models/ConsentRecord.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import PrivacyRequest from '../models/PrivacyRequest.js';
import ReconciliationRun from '../models/ReconciliationRun.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { checkLedgerReserveInvariant } from '../services/reconciliationService.js';
import { computeAuditEntryHash, GENESIS_HASH, verifyAuditChain } from '../utils/verifyAuditChain.js';
import { maskAccountNumber } from '../utils/security.js';

const ALL_MODELS = [
  AuthorizedAgent,
  ConsentRecord,
  Donation,
  Ledger,
  PrivacyRequest,
  ReconciliationRun,
  TransferAid,
  AidRequest,
  AuditLog,
  TreasuryReserve
];

const buildModels = (conn) =>
  Object.fromEntries(ALL_MODELS.map((m) => [m.modelName, conn.model(m.modelName, m.schema)]));

const seedSourceData = async (srcModels, reserveId) => {
  await srcModels.TreasuryReserve.create({ _id: reserveId, balance: 3500 });
  await srcModels.Donation.create({
    donorName: 'Synthetic Donor',
    donorEmail: 'donor@example.test',
    mobileNumber: '9000000001',
    amount: 5000,
    orderId: 'order_drill_001',
    paymentId: 'pay_drill_001',
    projectTitle: 'Restore Drill Relief',
    status: 'SUCCESS'
  });
  await srcModels.Ledger.create([
    {
      actionType: 'RECEIVED',
      target: 'Synthetic Donor',
      amount: 5000,
      transactionId: 'pay_drill_001',
      reason: 'Donation drill'
    },
    {
      actionType: 'SPENT',
      target: 'Synthetic Org',
      amount: 1500,
      transactionId: 'trf_drill_001',
      reason: 'Disbursement drill'
    }
  ]);
  await srcModels.TransferAid.create({
    orgName: 'Synthetic Org',
    address: '1 Test Road',
    ciaNumber: 'DRILL-001',
    email: 'org@example.test',
    accountNumber: '123456789012',
    ifscCode: 'TEST0001234',
    amount: 1500,
    senderEmail: 'admin@example.test',
    idempotencyKey: 'idem_drill_001',
    status: 'SETTLED'
  });
  await srcModels.AidRequest.create({
    beneficiaryEmail: 'beneficiary@example.test',
    projectTitle: 'Medical Support',
    amountRequested: 1500,
    justificationQuery: 'Synthetic drill record',
    status: 'APPROVED'
  });
  await srcModels.AuthorizedAgent.create({
    name: 'Drill Admin',
    email: 'admin@example.test',
    password: 'hashed_placeholder_not_real',
    role: 'ADMIN',
    isVerified: true,
    totpSecretEncrypted: 'encrypted_placeholder_not_real'
  });

  const e1Base = {
    seq: 1,
    action: 'DONATION_RECORDED',
    actorId: 'system',
    status: 'SUCCESS',
    timestamp: new Date('2026-12-27T10:00:00.000Z'),
    details: { amount: 5000, paymentId: 'pay_drill_001' },
    previousHash: GENESIS_HASH
  };
  const e1Hash = computeAuditEntryHash(e1Base);
  const e2Base = {
    seq: 2,
    action: 'TRANSFER_RECORDED',
    actorId: 'admin@example.test',
    status: 'SUCCESS',
    timestamp: new Date('2026-12-27T10:05:00.000Z'),
    details: { amount: 1500, idempotencyKey: 'idem_drill_001' },
    previousHash: e1Hash
  };
  await srcModels.AuditLog.create([
    { ...e1Base, entryHash: e1Hash },
    { ...e2Base, entryHash: computeAuditEntryHash(e2Base) }
  ]);
};

const exportSanitizedDump = async (srcModels, tmpDir) => {
  const exportStart = Date.now();
  const donations = await srcModels.Donation.find().select('-__v').lean();
  const ledger = await srcModels.Ledger.find().select('-__v').lean();
  const transfers = (await srcModels.TransferAid.find().select('-__v').lean()).map((t) => ({
    ...t,
    accountNumber: maskAccountNumber(t.accountNumber)
  }));
  const aidRequests = await srcModels.AidRequest.find().select('-__v').lean();
  const reserve = await srcModels.TreasuryReserve.find().select('-__v').lean();
  const auditLogs = await srcModels.AuditLog.find().sort({ seq: 1 }).select('-__v').lean();
  const agents = await srcModels.AuthorizedAgent.find()
    .select('-password -totpSecretEncrypted -lastUsedTotpStep -webauthnChallenge -__v')
    .lean();

  const dump = { donations, ledger, transfers, aidRequests, reserve, auditLogs, agents };
  const manifest = {
    exportedAt: new Date().toISOString(),
    counts: Object.fromEntries(Object.entries(dump).map(([k, v]) => [k, v.length]))
  };

  fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  for (const [k, v] of Object.entries(dump)) {
    fs.writeFileSync(path.join(tmpDir, `${k}.json`), JSON.stringify(v, null, 2));
  }
  return Date.now() - exportStart;
};

const verifyNoSensitiveLeaks = (tmpDir) => {
  const exportedAgentsRaw = fs.readFileSync(path.join(tmpDir, 'agents.json'), 'utf8');
  const exportedTransfersRaw = fs.readFileSync(path.join(tmpDir, 'transfers.json'), 'utf8');
  if (
    exportedAgentsRaw.includes('hashed_placeholder_not_real') ||
    exportedAgentsRaw.includes('encrypted_placeholder_not_real')
  ) {
    throw new Error('SECRET LEAK: password or TOTP field found in agent export');
  }
  if (exportedTransfersRaw.includes('123456789012')) {
    throw new Error('PII LEAK: unmasked bank account number found in transfer export');
  }
};

const restoreTargetDump = async (dstModels, tmpDir) => {
  const restoreStart = Date.now();
  const readDump = (name) => JSON.parse(fs.readFileSync(path.join(tmpDir, `${name}.json`), 'utf8'));
  const readManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'manifest.json'), 'utf8'));

  await dstModels.TreasuryReserve.insertMany(readDump('reserve'));
  await dstModels.Donation.insertMany(readDump('donations'));
  await dstModels.Ledger.insertMany(readDump('ledger'));
  await dstModels.TransferAid.insertMany(readDump('transfers'));
  await dstModels.AidRequest.insertMany(readDump('aidRequests'));
  await dstModels.AuditLog.insertMany(readDump('auditLogs'));
  await dstModels.AuthorizedAgent.insertMany(
    readDump('agents').map((a) => ({ ...a, password: 'reset_required_on_restore' }))
  );

  for (const model of Object.values(dstModels)) {
    await model.createIndexes();
  }
  return { restoreMs: Date.now() - restoreStart, readManifest };
};

const verifyRestoredState = async (dstModels, readManifest, reserveId) => {
  const restoredCounts = {
    donations: await dstModels.Donation.countDocuments(),
    ledger: await dstModels.Ledger.countDocuments(),
    transfers: await dstModels.TransferAid.countDocuments(),
    aidRequests: await dstModels.AidRequest.countDocuments(),
    reserve: await dstModels.TreasuryReserve.countDocuments(),
    auditLogs: await dstModels.AuditLog.countDocuments(),
    agents: await dstModels.AuthorizedAgent.countDocuments()
  };

  for (const [k, expected] of Object.entries(readManifest.counts)) {
    if (restoredCounts[k] !== expected) {
      throw new Error(`Count mismatch on ${k}: expected ${expected}, got ${restoredCounts[k]}`);
    }
  }

  const totalsAgg = await dstModels.Ledger.aggregate([
    { $group: { _id: '$actionType', total: { $sum: '$amount' } } }
  ]);
  const totals = Object.fromEntries(totalsAgg.map((r) => [r._id, r.total]));
  const reserveDoc = await dstModels.TreasuryReserve.findById(reserveId).lean();
  const invariant = checkLedgerReserveInvariant({
    totalReceived: totals.RECEIVED || 0,
    totalSpent: totals.SPENT || 0,
    reserveBalance: reserveDoc?.balance ?? 0
  });
  if (!invariant.ok) {
    throw new Error(`Invariant failed after restore: ${JSON.stringify(invariant)}`);
  }

  const restoredLogs = await dstModels.AuditLog.find().sort({ seq: 1 }).lean();
  const chain = verifyAuditChain(restoredLogs);
  if (!chain.valid) {
    throw new Error(`Audit chain verification failed after restore: ${JSON.stringify(chain.errors)}`);
  }
  return { restoredCounts, invariant, chain };
};

const closeSafe = async (resource) => {
  if (resource) await resource.close().catch(() => {});
};

const run = async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amanah-restore-drill-'));
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const reserveId = 'MAIN_INR';

  let sourceConn;
  let restoreConn;
  try {
    sourceConn = await mongoose
      .createConnection(replSet.getUri('restore_drill_source'), { autoIndex: true })
      .asPromise();
    const srcModels = buildModels(sourceConn);
    await seedSourceData(srcModels, reserveId);

    const exportMs = await exportSanitizedDump(srcModels, tmpDir);
    verifyNoSensitiveLeaks(tmpDir);

    restoreConn = await mongoose
      .createConnection(replSet.getUri('restore_drill_target'), { autoIndex: false })
      .asPromise();
    const dstModels = buildModels(restoreConn);
    const { restoreMs, readManifest } = await restoreTargetDump(dstModels, tmpDir);
    const { restoredCounts, invariant, chain } = await verifyRestoredState(
      dstModels,
      readManifest,
      reserveId
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'local-replica-set-restore-drill',
          exportMs,
          restoreMs,
          rtoMs: restoreMs,
          secretLeakCheck: 'PASS',
          piiMaskCheck: 'PASS',
          counts: restoredCounts,
          invariant,
          auditChain: { valid: chain.valid, checkedCount: chain.checkedCount }
        },
        null,
        2
      )
    );
  } finally {
    await closeSafe(sourceConn);
    await closeSafe(restoreConn);
    await replSet.stop().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
};

run().catch((err) => {
  console.error('Restore drill FAILED:', err.message);
  process.exitCode = 1;
});
