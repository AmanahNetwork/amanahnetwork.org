import mongoose from 'mongoose';
import { toMinorUnits } from '../utils/money.js';

const DonationSchema = new mongoose.Schema(
  {
    donorEmail: { type: String, required: true, lowercase: true, trim: true },
    donorName: {
      type: String,
      required: true,
      trim: true,
      maxlength: [100, 'Donor name cannot exceed 100 characters']
    },
    mobileNumber: { type: String, required: true, trim: true, maxlength: 20 },
    amount: { type: Number, required: true, min: [1, 'Donation must be at least 1'] },
    amountMinor: {
      type: Number,
      default: null,
      validate: {
        /** @param {unknown} v */
        validator: (v) => v === null || v === undefined || (Number.isSafeInteger(v) && Number(v) >= 0),
        message: 'amountMinor must be a non-negative safe integer'
      }
    },
    projectTitle: { type: String, required: true, trim: true, maxlength: 120 },
    orderId: { type: String, required: true },
    receipt: { type: String, trim: true, default: undefined },
    paymentId: { type: String, required: true, unique: true, index: true },
    status: { type: String, required: true, default: 'PENDING' },
    currency: { type: String, default: 'INR' }
  },
  { timestamps: true }
);

DonationSchema.pre('save', function () {
  if (Number.isFinite(this.amount)) {
    this.amountMinor = toMinorUnits(this.amount);
  }
});

DonationSchema.index({ createdAt: -1 });
DonationSchema.index({ donorEmail: 1, createdAt: -1 });
DonationSchema.index({ receipt: 1 }, { sparse: true });

const Donation = mongoose.models.Donation || mongoose.model('Donation', DonationSchema);
export default Donation;
