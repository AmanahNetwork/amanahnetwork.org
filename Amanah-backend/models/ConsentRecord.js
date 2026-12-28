import mongoose from 'mongoose';

const ConsentRecordSchema = new mongoose.Schema(
  {
    subjectHash: { type: String, required: true, index: true },
    policyVersion: { type: String, required: true, default: '1.0' },
    essential: { type: Boolean, default: true },
    analytics: { type: Boolean, default: false },
    functional: { type: Boolean, default: false },
    action: { type: String, enum: ['GRANTED', 'UPDATED', 'WITHDRAWN'], default: 'GRANTED' },
    ipAddress: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    // FLAG FOR LAWYER: confirm DPDP consent-log retention duration (default 3 years)
    retentionExpiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 3 * 365 * 24 * 60 * 60 * 1000)
    }
  },
  { timestamps: true }
);

ConsentRecordSchema.index({ createdAt: -1 });
ConsentRecordSchema.index({ retentionExpiresAt: 1 }, { expireAfterSeconds: 0 });

const ConsentRecord =
  mongoose.models.ConsentRecord || mongoose.model('ConsentRecord', ConsentRecordSchema);
export default ConsentRecord;
