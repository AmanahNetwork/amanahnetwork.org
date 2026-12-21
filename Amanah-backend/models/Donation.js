import mongoose from 'mongoose';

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
    projectTitle: { type: String, required: true, trim: true, maxlength: 120 },
    orderId: { type: String, required: true },
    paymentId: { type: String, required: true, unique: true, index: true },
    status: { type: String, required: true, default: 'PENDING' },
    currency: { type: String, default: 'INR' }
  },
  { timestamps: true }
);

DonationSchema.index({ createdAt: -1 });
DonationSchema.index({ donorEmail: 1, createdAt: -1 });

const Donation = mongoose.models.Donation || mongoose.model('Donation', DonationSchema);
export default Donation;