import mongoose from 'mongoose';
import crypto from 'crypto';

const GENESIS_HASH = 'GENESIS';

/**
 * @param {unknown} value
 * @returns {string}
 */
const stableStringify = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(',')}}`;
};

const AuditLogSchema = new mongoose.Schema(
  {
    seq: { type: Number, unique: true, sparse: true, index: true },
    action: { type: String, required: true, index: true },
    actorId: { type: String, default: null },
    actorEmail: { type: String, default: null },
    actorRole: { type: String, default: 'ANONYMOUS' },
    targetResource: { type: String, default: null },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
    status: {
      type: String,
      enum: ['SUCCESS', 'FAILED', 'BLOCKED'],
      default: 'SUCCESS',
      index: true
    },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    previousHash: { type: String, default: GENESIS_HASH },
    entryHash: { type: String, default: null },
    timestamp: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

AuditLogSchema.index({ action: 1, timestamp: -1 });

AuditLogSchema.pre('save', function () {
  if (!this.timestamp) this.timestamp = new Date();
  if (!this.previousHash) this.previousHash = GENESIS_HASH;
  const content = `${this.seq ?? ''}|${this.action}|${this.actorId}|${this.status}|${this.timestamp.toISOString()}|${stableStringify(this.details)}|${this.previousHash}`;
  this.entryHash = crypto.createHash('sha256').update(content).digest('hex');
});

const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);
export default AuditLog;
