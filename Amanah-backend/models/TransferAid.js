import mongoose from 'mongoose';
import { toMinorUnits } from '../utils/money.js';
import {
  decryptField,
  encryptField,
  extractLast4,
  isEncryptedField
} from '../utils/fieldEncryption.js';

const TransferAidSchema = new mongoose.Schema({
  orgName: { type: String, required: true, trim: true, maxlength: 150 },
  address: { type: String, required: true, trim: true, maxlength: 300 },
  ciaNumber: { type: String, required: true, trim: true, maxlength: 64 },
  email: { type: String, required: true, lowercase: true, trim: true },

  amount: { type: Number, required: true, min: [0.01, 'Transfer amount must be positive'] },
  amountMinor: {
    type: Number,
    default: null,
    validate: {
      /** @param {unknown} v */
      validator: (v) => v === null || v === undefined || (Number.isSafeInteger(v) && Number(v) >= 0),
      message: 'amountMinor must be a non-negative safe integer'
    }
  },
  accountNumber: { type: String, required: true, trim: true },
  accountNumberLast4: { type: String, default: '', trim: true },
  ifscCode: { type: String, required: true, uppercase: true, trim: true },

  idempotencyKey: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  status: {
    type: String,
    enum: ['PENDING', 'INITIATED', 'SETTLED', 'FAILED'],
    default: 'PENDING',
    index: true
  },
  providerPayoutId: { type: String, default: null },
  failureReason: { type: String, default: null },
  responsePayload: { type: mongoose.Schema.Types.Mixed, default: null },

  date: { type: Date, default: Date.now },

  agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'AuthorizedAgent', required: false },
  senderEmail: { type: String, required: true, trim: true },
  authorizedAt: { type: Date, default: Date.now }
});

TransferAidSchema.pre('save', function () {
  if (Number.isFinite(this.amount)) {
    this.amountMinor = toMinorUnits(this.amount);
  }
  if (this.accountNumber) {
    if (!isEncryptedField(this.accountNumber)) {
      if (!this.accountNumberLast4) {
        this.accountNumberLast4 = extractLast4(this.accountNumber);
      }
      const encrypted = encryptField(this.accountNumber);
      if (typeof encrypted === 'string') {
        this.accountNumber = encrypted;
      }
    } else if (!this.accountNumberLast4) {
      try {
        this.accountNumberLast4 = extractLast4(decryptField(this.accountNumber));
      } catch {
        // Leave last4 empty if decrypt key is unavailable during save
      }
    }
  }
});

TransferAidSchema.index({ providerPayoutId: 1 }, { sparse: true });
TransferAidSchema.index({ date: -1 });

const TransferAid = mongoose.models.TransferAid || mongoose.model('TransferAid', TransferAidSchema);
export default TransferAid;
