import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
  fromMinorUnits,
  isValidMinorUnits,
  shouldUseMinorUnits,
  toMinorUnits
} from '../utils/money.js';
import { down, up } from '../migrations/20261228010000-backfill-minor-units.js';

let replSet;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('minor_units_test'));
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('money helpers handle float edge cases and reject invalid values', () => {
  assert.equal(toMinorUnits(19.99), 1999);
  assert.equal(toMinorUnits(0.1 + 0.2), 30);
  assert.equal(toMinorUnits('250.50'), 25050);
  assert.equal(fromMinorUnits(1999), 19.99);
  assert.equal(isValidMinorUnits(0), true);
  assert.equal(isValidMinorUnits(-1), false);
  assert.equal(isValidMinorUnits(-1, { allowNegative: true }), true);
  assert.equal(isValidMinorUnits(1.5), false);
  assert.throws(() => toMinorUnits(Number.NaN), TypeError);
  assert.throws(() => toMinorUnits(1e20), RangeError);
  assert.throws(() => fromMinorUnits(12.34), TypeError);

  const prev = process.env.USE_MINOR_UNITS;
  delete process.env.USE_MINOR_UNITS;
  assert.equal(shouldUseMinorUnits(), false);
  process.env.USE_MINOR_UNITS = 'true';
  assert.equal(shouldUseMinorUnits(), true);
  if (prev === undefined) delete process.env.USE_MINOR_UNITS;
  else process.env.USE_MINOR_UNITS = prev;
});

test('ADR 0004 backfill migration is idempotent, preserves ledger==reserve invariant, and rolls back cleanly', async () => {
  const db = mongoose.connection.db;

  // Insert legacy float-only records directly (simulating pre-ADR-0004 documents)
  await db
    .collection('donations')
    .insertOne({ paymentId: 'pay_m1', amount: 19.99, status: 'SUCCESS' });
  await db.collection('ledgers').insertMany([
    { actionType: 'RECEIVED', target: 'Alice', amount: 19.99, transactionId: 'pay_m1' },
    { actionType: 'SPENT', target: 'Clinic', amount: 5.5, transactionId: 'trf_m1' }
  ]);
  await db.collection('treasuryreserves').insertOne({ _id: 'MAIN_INR', balance: 14.49 });
  await db
    .collection('transferaids')
    .insertOne({ idempotencyKey: 'idem_m1', amount: 5.5, status: 'SETTLED' });
  await db.collection('aidrequests').insertOne({ projectTitle: 'Books', amountRequested: 500 });

  await up(db);

  const donation = await db.collection('donations').findOne({ paymentId: 'pay_m1' });
  assert.equal(donation.amountMinor, 1999);

  const ledgers = await db.collection('ledgers').find().toArray();
  const netMinor = ledgers.reduce(
    (acc, l) => acc + (l.actionType === 'RECEIVED' ? l.amountMinor : -l.amountMinor),
    0
  );
  const reserve = await db.collection('treasuryreserves').findOne({ _id: 'MAIN_INR' });
  assert.equal(reserve.balanceMinor, 1449);
  assert.equal(
    netMinor,
    reserve.balanceMinor,
    'sum(Ledger.amountMinor) must equal TreasuryReserve.balanceMinor'
  );

  const transfer = await db.collection('transferaids').findOne({ idempotencyKey: 'idem_m1' });
  assert.equal(transfer.amountMinor, 550);

  const aidReq = await db.collection('aidrequests').findOne({ projectTitle: 'Books' });
  assert.equal(aidReq.amountRequestedMinor, 50000);

  // Idempotent re-run must keep exact integer values unchanged
  await up(db);
  const donationAgain = await db.collection('donations').findOne({ paymentId: 'pay_m1' });
  assert.equal(donationAgain.amountMinor, 1999);

  // Rollback unsets all minor-unit fields while leaving legacy float fields intact
  await down(db);
  const rolledBack = await db.collection('donations').findOne({ paymentId: 'pay_m1' });
  assert.equal('amountMinor' in rolledBack, false);
  assert.equal(rolledBack.amount, 19.99);
});

test('Mongoose pre-save hooks dual-write exact integer minor units across all 5 money models', async () => {
  const { default: Donation } = await import('../models/Donation.js');
  const { default: Ledger } = await import('../models/Ledger.js');
  const { default: TreasuryReserve } = await import('../models/TreasuryReserve.js');
  const { default: TransferAid } = await import('../models/TransferAid.js');
  const { default: AidRequest } = await import('../models/AidRequest.js');

  const d = await Donation.create({
    donorEmail: 'm@example.org',
    donorName: 'Minor Tester',
    mobileNumber: '9876543210',
    amount: 49.95,
    projectTitle: 'Water',
    orderId: 'ord_m',
    paymentId: 'pay_m_hook'
  });
  assert.equal(d.amountMinor, 4995);

  const l = await Ledger.create({
    actionType: 'RECEIVED',
    target: 'Minor Tester',
    amount: 49.95,
    transactionId: 'pay_m_hook'
  });
  assert.equal(l.amountMinor, 4995);

  const r = await TreasuryReserve.create({ _id: 'TEST_INR', balance: 49.95 });
  assert.equal(r.balanceMinor, 4995);

  const t = await TransferAid.create({
    orgName: 'Aid Org',
    address: '1 St',
    ciaNumber: 'CIA-M',
    email: 'aid@example.org',
    amount: 12.34,
    accountNumber: '123456789012',
    ifscCode: 'SBIN0001234',
    idempotencyKey: 'idem_m_hook',
    senderEmail: 'admin@example.org'
  });
  assert.equal(t.amountMinor, 1234);

  const a = await AidRequest.create({
    beneficiaryEmail: 'b@example.org',
    projectTitle: 'Meals',
    amountRequested: 1200.5,
    justificationQuery: 'Mid-day meals'
  });
  assert.equal(a.amountRequestedMinor, 120050);
});
