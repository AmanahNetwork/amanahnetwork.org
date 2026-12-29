import mongoose from 'mongoose'; // Use ES Module import
import { toMinorUnits } from '../utils/money.js';

// Define the schema using the variable name 'ledgerSchema'
const ledgerSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now },
  actionType: {
    type: String,
    enum: ['RECEIVED', 'SPENT'],
    required: true
  },
  target: { type: String, required: true },
  amount: { type: Number, required: true },
  amountMinor: {
    type: Number,
    default: null,
    validate: {
      /** @param {unknown} v */
      validator: (v) => v === null || v === undefined || (Number.isSafeInteger(v) && Number(v) >= 0),
      message: 'amountMinor must be a non-negative safe integer'
    }
  },
  transactionId: { type: String, required: true, index: true }
});

ledgerSchema.pre('save', function () {
  if (Number.isFinite(this.amount)) {
    this.amountMinor = toMinorUnits(this.amount);
  }
});

ledgerSchema.index({ timestamp: -1 });
ledgerSchema.index({ actionType: 1, timestamp: -1 });
ledgerSchema.index({ actionType: 1, transactionId: 1 }, { unique: true });

// Export using the SAME variable name 'ledgerSchema'
const ledger = mongoose.models.Ledger || mongoose.model('Ledger', ledgerSchema);
export default ledger;
