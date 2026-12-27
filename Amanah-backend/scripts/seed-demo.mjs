/**
 * Seeds a DEMO database with SYNTHETIC data only.
 * SAFETY: Refuses to run in production or without DEMO_SEED_ALLOWED=true.
 *
 * Usage:
 *   $env:DEMO_SEED_ALLOWED='true'; $env:NODE_ENV='development'; node scripts/seed-demo.mjs
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import AidRequest from '../models/AidRequest.js';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TreasuryReserve from '../models/TreasuryReserve.js';

if (process.env.NODE_ENV === 'production' || process.env.DEMO_SEED_ALLOWED !== 'true') {
  console.error('Refusing to seed demo data. Set NODE_ENV=development and DEMO_SEED_ALLOWED=true on a synthetic demo DB.');
  process.exit(1);
}

const run = async () => {
  const org = getOrgConfig();
  await connectDB();

  const donations = [
    { donorEmail: 'alice.demo@example.invalid', donorName: 'Alice Demo', mobileNumber: '9000000001', amount: 5000, projectTitle: 'School Kits', orderId: 'order_demo_1', paymentId: 'pay_demo_1', status: 'SUCCESS', currency: org.currency },
    { donorEmail: 'bharat.demo@example.invalid', donorName: 'Bharat Demo', mobileNumber: '9000000002', amount: 12000, projectTitle: 'Tuition Fund', orderId: 'order_demo_2', paymentId: 'pay_demo_2', status: 'SUCCESS', currency: org.currency },
    { donorEmail: 'clara.demo@example.invalid', donorName: 'Clara Demo', mobileNumber: '9000000003', amount: 3000, projectTitle: 'Community Meals', orderId: 'order_demo_3', paymentId: 'pay_demo_3', status: 'SUCCESS', currency: org.currency }
  ];

  for (const d of donations) {
    await Donation.updateOne({ paymentId: d.paymentId }, { $setOnInsert: d }, { upsert: true });
    await Ledger.updateOne(
      { actionType: 'RECEIVED', transactionId: d.paymentId },
      { $setOnInsert: { actionType: 'RECEIVED', target: d.donorName, amount: d.amount, transactionId: d.paymentId, timestamp: new Date() } },
      { upsert: true }
    );
  }

  await AidRequest.updateOne(
    { beneficiaryEmail: 'school.demo@example.invalid', projectTitle: 'Demo Library Books' },
    {
      $setOnInsert: {
        beneficiaryEmail: 'school.demo@example.invalid',
        projectTitle: 'Demo Library Books',
        amountRequested: 4500,
        justificationQuery: 'Synthetic demo request for textbooks.',
        status: 'UNDER_REVIEW',
        statusChangedAt: new Date()
      }
    },
    { upsert: true }
  );

  await TreasuryReserve.updateOne(
    { _id: org.reserveId },
    { $setOnInsert: { currency: org.currency, balance: 20000, updatedBy: 'seed_demo' } },
    { upsert: true }
  );

  console.log(`Synthetic demo data ready for ${org.name} (${org.currency}).`);
};

run()
  .catch((err) => {
    console.error('Demo seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  });
