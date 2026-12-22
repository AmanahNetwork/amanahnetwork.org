import mongoose from 'mongoose';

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
    justificationQuery: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000
    },
    status: {
      type: String,
      enum: ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'],
      default: 'PENDING'
    }
  },
  { timestamps: true }
);

AidRequestSchema.index({ status: 1, createdAt: -1 });
AidRequestSchema.index({ beneficiaryEmail: 1, createdAt: -1 });

const AidRequest =
  mongoose.models.AidRequest || mongoose.model('AidRequest', AidRequestSchema);
export default AidRequest;
