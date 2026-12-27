import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import TreasuryReserve from '../models/TreasuryReserve.js';

const org = getOrgConfig();
const initialBalance = Number(
  process.env.INITIAL_TREASURY_BALANCE || process.env.INITIAL_TREASURY_BALANCE_INR || 0
);

await connectDB();
await TreasuryReserve.updateOne(
  { _id: org.reserveId },
  {
    $setOnInsert: {
      currency: org.currency,
      balance: initialBalance,
      updatedBy: 'seed_script'
    }
  },
  { upsert: true }
);

console.log(`TreasuryReserve ${org.reserveId} ready (initial balance if new: ${initialBalance} ${org.currency})`);
await mongoose.disconnect();