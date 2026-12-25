import AuditCounter from '../models/AuditCounter.js';
import AuditLog from '../models/AuditLog.js';
import { connectDB } from '../config/db.js';
import { GENESIS_HASH } from './verifyAuditChain.js';
import logger from './logger.js';

const COUNTER_ID = 'audit_log_seq';

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, k) => {
        acc[k] = canonicalize(value[k]);
        return acc;
      }, {});
  }
  return value;
}

/**
 * Record a tamper-evident audit event with atomic MongoDB sequence allocation.
 * Note: Under high serverless concurrency, strict hash-chain linearizability
 * still requires a single-writer lock or conditional update on previousHash;
 * AuditCounter prevents duplicate/colliding seq numbers across isolates.
 */
export const recordAudit = async ({
  req,
  action,
  actorId = null,
  actorEmail = null,
  actorRole = 'ANONYMOUS',
  targetResource = null,
  status = 'SUCCESS',
  details = {}
}) => {
  const ipAddress = req
    ? req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || ''
    : '';
  const userAgent = req ? req.headers['user-agent'] || '' : '';
  const resolvedActorId = actorId || req?.user?._id || null;
  const resolvedActorEmail = actorEmail || req?.user?.email || null;
  const resolvedRole =
    actorRole !== 'ANONYMOUS' ? actorRole : req?.user?.role || 'ANONYMOUS';
  const normalizedIp = String(ipAddress).split(',')[0].trim();
  const normalizedUa = String(userAgent).slice(0, 255);
  const safeDetails = canonicalize(details);

  try {
    await connectDB();
    const counter = await AuditCounter.findOneAndUpdate(
      { _id: COUNTER_ID },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );

    const seq = counter.seq;
    const prevEntry =
      seq > 1
        ? await AuditLog.findOne({ seq: { $lt: seq } })
          .sort({ seq: -1 })
          .select('entryHash')
          .lean()
        : null;
    const previousHash = prevEntry?.entryHash || GENESIS_HASH;
    const timestamp = new Date();

    const logEntry = new AuditLog({
      seq,
      action,
      actorId: resolvedActorId ? String(resolvedActorId) : null,
      actorEmail: resolvedActorEmail,
      actorRole: resolvedRole,
      targetResource,
      ipAddress: normalizedIp,
      userAgent: normalizedUa,
      status,
      details: safeDetails,
      previousHash,
      timestamp
    });

    await logEntry.save();
  } catch (err) {
    // Non-blocking: audit logging failures must never bring down primary transactions
    logger.error({ err: err.message, action }, 'Failed to write audit log entry');
  }
};