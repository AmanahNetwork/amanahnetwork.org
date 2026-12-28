import mongoose from 'mongoose';

const DeadLetterJobSchema = new mongoose.Schema(
  {
    jobName: { type: String, required: true, index: true },
    requestId: { type: String, default: null },
    errorMessage: { type: String, required: true, maxlength: 1000 },
    payloadSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    attempts: { type: Number, default: 1 },
    status: { type: String, enum: ['OPEN', 'RETRIED', 'RESOLVED'], default: 'OPEN', index: true },
    createdAt: { type: Date, default: Date.now, index: true }
  },
  { collection: 'deadletterjobs' }
);

const DeadLetterJob =
  mongoose.models.DeadLetterJob || mongoose.model('DeadLetterJob', DeadLetterJobSchema);
export default DeadLetterJob;
