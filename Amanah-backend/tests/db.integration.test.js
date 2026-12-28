import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import AidRequest from '../models/AidRequest.js';
import AuditLog from '../models/AuditLog.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import { createLedgerEntry } from '../services/ledgerService.js';
import { checkLedgerReserveInvariant } from '../services/reconciliationService.js';
import { GENESIS_HASH, verifyAuditChain } from '../utils/verifyAuditChain.js';

const SKIP = process.env.SKIP_MEMORY_DB === 'true';

let replSet;

test(
  'Real MongoDB Replica-Set Transaction & Concurrency Tests',
  { skip: SKIP, timeout: 120000 },
  async (t) => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' }
    });
    const uri = replSet.getUri();
    await mongoose.connect(uri, { autoIndex: true });

    await Promise.all([
      AidRequest.createIndexes(),
      AuditLog.createIndexes(),
      Donation.createIndexes(),
      Ledger.createIndexes(),
      TreasuryReserve.createIndexes()
    ]);

    t.after(async () => {
      await mongoose.disconnect().catch(() => {});
      if (replSet) await replSet.stop().catch(() => {});
    });

    await t.test(
      '1. Duplicate donation paymentId and ledger txId cannot double-credit',
      async () => {
        await TreasuryReserve.create({ _id: 'MAIN_INR', currency: 'INR', balance: 0 });

        const recordDonation = async () => {
          const session = await mongoose.startSession();
          try {
            await session.withTransaction(async () => {
              await Donation.create(
                [
                  {
                    donorEmail: 'donor@example.org',
                    donorName: 'Test Donor',
                    mobileNumber: '9876543210',
                    amount: 1000,
                    projectTitle: 'Education',
                    orderId: 'order_dup',
                    paymentId: 'pay_dup_1',
                    status: 'SUCCESS'
                  }
                ],
                { session }
              );
              await TreasuryReserve.findOneAndUpdate(
                { _id: 'MAIN_INR' },
                { $inc: { balance: 1000 } },
                { session }
              );
              await createLedgerEntry('RECEIVED', 'Test Donor', 1000, 'pay_dup_1', session);
            });
          } catch (err) {
            if (err?.code !== 11000) throw err;
          } finally {
            await session.endSession();
          }
        };

        await Promise.all([recordDonation(), recordDonation()]);

        const donationCount = await Donation.countDocuments({ paymentId: 'pay_dup_1' });
        const ledgerCount = await Ledger.countDocuments({
          actionType: 'RECEIVED',
          transactionId: 'pay_dup_1'
        });
        const reserve = await TreasuryReserve.findById('MAIN_INR').lean();

        assert.equal(donationCount, 1);
        assert.equal(ledgerCount, 1);
        assert.equal(reserve.balance, 1000);
      }
    );

    await t.test(
      '2. Concurrent reserve debits cannot double-spend or drop below zero',
      async () => {
        const attemptSpend = async (txId, amount) => {
          const session = await mongoose.startSession();
          try {
            let debited = false;
            await session.withTransaction(async () => {
              const updated = await TreasuryReserve.findOneAndUpdate(
                { _id: 'MAIN_INR', balance: { $gte: amount } },
                { $inc: { balance: -amount } },
                { returnDocument: 'after', session }
              );
              if (!updated) return;
              await createLedgerEntry('SPENT', 'Beneficiary', amount, txId, session);
              debited = true;
            });
            return debited;
          } finally {
            await session.endSession();
          }
        };

        const results = await Promise.all([
          attemptSpend('spend_1', 700),
          attemptSpend('spend_2', 700)
        ]);

        assert.equal(
          results.filter(Boolean).length,
          1,
          'Exactly one concurrent spend must succeed'
        );
        const reserve = await TreasuryReserve.findById('MAIN_INR').lean();
        assert.equal(reserve.balance, 300);

        const agg = await Ledger.aggregate([
          { $group: { _id: '$actionType', total: { $sum: '$amount' } } }
        ]);
        const totals = Object.fromEntries(agg.map((x) => [x._id, x.total]));
        const invariant = checkLedgerReserveInvariant({
          totalReceived: totals.RECEIVED || 0,
          totalSpent: totals.SPENT || 0,
          reserveBalance: reserve.balance
        });
        assert.equal(invariant.ok, true, `Invariant drifted: ${JSON.stringify(invariant)}`);
      }
    );

    await t.test('3. Concurrent AidRequest atomic transitions allow only one winner', async () => {
      const reqDoc = await AidRequest.create({
        beneficiaryEmail: 'school@example.org',
        projectTitle: 'Desks',
        amountRequested: 300,
        justificationQuery: 'Need classroom desks.',
        status: 'UNDER_REVIEW'
      });

      const approve = () =>
        AidRequest.findOneAndUpdate(
          { _id: reqDoc._id, status: 'UNDER_REVIEW' },
          { $set: { status: 'APPROVED', statusChangedAt: new Date() } },
          { returnDocument: 'after' }
        ).lean();

      const [a, b] = await Promise.all([approve(), approve()]);
      const winners = [a, b].filter(Boolean);
      assert.equal(winners.length, 1, 'Only one concurrent transition may succeed');
    });

    await t.test(
      '4. AuditLog hash chain verifies end-to-end on real persisted documents',
      async () => {
        const e1 = new AuditLog({
          seq: 1,
          action: 'DONATION_VERIFIED',
          actorId: 'donor_1',
          status: 'SUCCESS',
          details: { amount: 1000 },
          previousHash: GENESIS_HASH,
          timestamp: new Date('2026-12-27T10:00:00.000Z')
        });
        await e1.save();

        const e2 = new AuditLog({
          seq: 2,
          action: 'AID_TRANSFER',
          actorId: 'admin_1',
          status: 'SUCCESS',
          details: { amount: 700 },
          previousHash: e1.entryHash,
          timestamp: new Date('2026-12-27T10:05:00.000Z')
        });
        await e2.save();

        const logs = await AuditLog.find().sort({ seq: 1 }).lean();
        const check = verifyAuditChain(logs);
        assert.equal(check.valid, true, JSON.stringify(check.errors));
        assert.equal(check.checkedCount, 2);
      }
    );
  }
);
