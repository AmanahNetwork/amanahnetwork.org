import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import TreasuryReserve from '../models/TreasuryReserve.js';

const initialBalance = Number(process.env.INITIAL_TREASURY_BALANCE_INR || 0);

await connectDB();
await TreasuryReserve.updateOne(
    { _id: 'MAIN_INR' },
    {
        $setOnInsert: {
            currency: 'INR',
            balance: initialBalance,
            updatedBy: 'seed_script'
        }
    },
    { upsert: true }
);

console.log(`TreasuryReserve MAIN_INR ready (initial balance if new: ${initialBalance} INR)`);
await mongoose.disconnect();