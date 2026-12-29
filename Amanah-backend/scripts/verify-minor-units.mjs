/**
 * Read-only verification script checking *Minor integer parity across all money collections
 * before cutting over USE_MINOR_UNITS=true in production (per ADR 0004).
 *
 * Usage: MONGO_URI="mongodb+srv://..." node scripts/verify-minor-units.mjs
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Donation from '../models/Donation.js';
import Ledger from '../models/Ledger.js';
import TransferAid from '../models/TransferAid.js';
import TreasuryReserve from '../models/TreasuryReserve.js';
import AidRequest from '../models/AidRequest.js';
import { toMinorUnits } from '../utils/money.js';

const CHECKS = [
  { name: 'Donation', model: Donation, major: 'amount', minor: 'amountMinor' },
  { name: 'Ledger', model: Ledger, major: 'amount', minor: 'amountMinor' },
  { name: 'TransferAid', model: TransferAid, major: 'amount', minor: 'amountMinor' },
  { name: 'TreasuryReserve', model: TreasuryReserve, major: 'balance', minor: 'balanceMinor' },
  { name: 'AidRequest', model: AidRequest, major: 'amountRequested', minor: 'amountRequestedMinor' }
];

async function inspectCollection({ name, model, major, minor }) {
  let total = 0;
  let missingMinor = 0;
  let mismatched = 0;
  const cursor = model.find({}, { [major]: 1, [minor]: 1 }).lean().cursor();
  for await (const doc of cursor) {
    total += 1;
    const minorVal = doc[minor];
    if (minorVal === null || minorVal === undefined || !Number.isSafeInteger(minorVal)) {
      missingMinor += 1;
      continue;
    }
    if (minorVal !== toMinorUnits(doc[major] ?? 0)) {
      mismatched += 1;
    }
  }
  return { name, total, missingMinor, mismatched, ok: missingMinor === 0 && mismatched === 0 };
}

async function main() {
  const uri = (process.env.MONGO_URI || '').trim();
  if (!uri) {
    console.error('MONGO_URI is required.');
    process.exit(1);
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const results = [];
    for (const check of CHECKS) {
      results.push(await inspectCollection(check));
    }
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2));
    if (results.some((r) => !r.ok)) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();
