import mongoose from 'mongoose';

const PrivacyRequestSchema = new mongoose.Schema(
  {
    requesterEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    requestType: {
      type: String,
      enum: ['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAW_CONSENT'],
      required: true
    },
    details: { type: String, trim: true, maxlength: 2000, default: '' },
    status: {
      type: String,
      enum: ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'],
      default: 'OPEN',
      index: true
    },
    resolutionNote: { type: String, trim: true, maxlength: 1000, default: '' },
    resolvedBy: { type: String, default: null },
    resolvedAt: { type: Date, default: null },
    // FLAG FOR LAWYER: confirm statutory SLA window under DPDP rules (default 30 days)
    dueAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      index: true
    }
  },
  { timestamps: true }
);

PrivacyRequestSchema.index({ status: 1, createdAt: -1 });
PrivacyRequestSchema.index({ status: 1, dueAt: 1 });

const PrivacyRequest =
  mongoose.models.PrivacyRequest || mongoose.model('PrivacyRequest', PrivacyRequestSchema);
export default PrivacyRequest;
