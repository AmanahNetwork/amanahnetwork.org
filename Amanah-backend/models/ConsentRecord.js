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
    userAgent: { type: String, default: '' }
  },
  { timestamps: true }
);

ConsentRecordSchema.index({ createdAt: -1 });

const ConsentRecord =
  mongoose.models.ConsentRecord || mongoose.model('ConsentRecord', ConsentRecordSchema);
export default ConsentRecord;
