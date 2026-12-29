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

const extractRequestMeta = (req) => {
  const ip = req ? req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '' : '';
  const ua = req ? req.headers['user-agent'] || '' : '';
  return {
    ipAddress: String(ip).split(',')[0].trim(),
    userAgent: String(ua).slice(0, 255)
  };
};

const resolveActorId = (actorId, req) => {
  const id = actorId || req?.user?._id;
  return id ? String(id) : null;
};

const resolveActorRole = (actorRole, req) =>
  actorRole !== 'ANONYMOUS' ? actorRole : req?.user?.role || 'ANONYMOUS';

const resolveActorFields = ({ req, actorId, actorEmail, actorRole }) => ({
  actorId: resolveActorId(actorId, req),
  actorEmail: actorEmail || req?.user?.email || null,
  actorRole: resolveActorRole(actorRole, req)
});

const fetchPreviousHash = async (seq) => {
  if (seq <= 1) return GENESIS_HASH;
  const prevEntry = await AuditLog.findOne({ seq: { $lt: seq } })
    .sort({ seq: -1 })
    .select('entryHash')
    .lean();
  return prevEntry?.entryHash || GENESIS_HASH;
};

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
  const meta = extractRequestMeta(req);
  const actor = resolveActorFields({ req, actorId, actorEmail, actorRole });
  const safeDetails = canonicalize(details);

  try {
    await connectDB();
    const counter = await AuditCounter.findOneAndUpdate(
      { _id: COUNTER_ID },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );
    const previousHash = await fetchPreviousHash(counter.seq);
    const logEntry = new AuditLog({
      seq: counter.seq,
      action,
      ...actor,
      ...meta,
      targetResource,
      status,
      details: safeDetails,
      previousHash,
      timestamp: new Date()
    });
    await logEntry.save();
  } catch (err) {
    logger.error({ err: err.message, action }, 'Failed to write audit log entry');
  }
};
