import mongoose from 'mongoose';

const rateLimitRecordSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true
  },
  hits: {
    type: Number,
    default: 0
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expireAfterSeconds: 0 }
  }
});

export default mongoose.models.RateLimitRecord || mongoose.model('RateLimitRecord', rateLimitRecordSchema);
