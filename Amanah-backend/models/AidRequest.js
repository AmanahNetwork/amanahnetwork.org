import mongoose from 'mongoose';
import { toMinorUnits } from '../utils/money.js';

const AidRequestSchema = new mongoose.Schema(
  {
    beneficiaryEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true
    },
    projectTitle: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    amountRequested: {
      type: Number,
      required: true,
      min: [1, 'Requested amount must be at least 1'],
      max: [10000000, 'Requested amount exceeds maximum limit']
    },
    amountRequestedMinor: {
      type: Number,
      default: null,
      validate: {
        /** @param {unknown} v */
        validator: (v) => v === null || v === undefined || (Number.isSafeInteger(v) && Number(v) >= 0),
        message: 'amountRequestedMinor must be a non-negative safe integer'
      }
    },
    justificationQuery: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000
    },
    status: {
      type: String,
      enum: ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'DISBURSED', 'REJECTED'],
      default: 'PENDING'
    },
    statusChangedAt: {
      type: Date,
      default: Date.now
    },
    slaEscalatedAt: {
      type: Date,
      default: null
    },
    decisionNote: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: ''
    },
    decidedBy: {
      type: String,
      default: null
    },
    linkedTransferId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TransferAid',
      default: null
    },
    history: {
      type: [
        new mongoose.Schema(
          {
            from: { type: String, required: true },
            to: { type: String, required: true },
            actorId: { type: String, default: null },
            actorRole: { type: String, default: null },
            note: { type: String, default: '' },
            idempotencyKey: { type: String, default: null },
            at: { type: Date, default: Date.now }
          },
          { _id: false }
        )
      ],
      default: []
    }
  },
  { timestamps: true }
);

AidRequestSchema.pre('save', function () {
  if (Number.isFinite(this.amountRequested)) {
    this.amountRequestedMinor = toMinorUnits(this.amountRequested);
  }
});

AidRequestSchema.index({ status: 1, createdAt: -1 });
AidRequestSchema.index({ status: 1, statusChangedAt: 1 });
AidRequestSchema.index({ beneficiaryEmail: 1, createdAt: -1 });

const AidRequest = mongoose.models.AidRequest || mongoose.model('AidRequest', AidRequestSchema);
export default AidRequest;
