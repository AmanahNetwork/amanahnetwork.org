import AuditCounter from '../models/AuditCounter.js';
import AuditLog from '../models/AuditLog.js';
import { connectDB } from '../config/db.js';
import { GENESIS_HASH } from './verifyAuditChain.js';
import logger from './logger.js';

const COUNTER_ID = 'audit_log_seq';

/**
 * @typedef {{
 *   headers?: Record<string, string | string[] | undefined>,
 *   socket?: { remoteAddress?: string },
 *   ip?: string,
 *   user?: { _id?: unknown, email?: string, role?: string }
 * }} AuditRequest
 */

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const record = /** @type {Record<string, unknown>} */ (value);
    /** @type {Record<string, unknown>} */
    const sorted = {};
    for (const k of Object.keys(record).sort()) {
      sorted[k] = canonicalize(record[k]);
    }
    return sorted;
  }
  return value;
}

/**
 * @param {AuditRequest | null | undefined} req
 * @returns {{ ipAddress: string, userAgent: string }}
 */
const extractRequestMeta = (req) => {
  const ip = req ? req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '' : '';
  const ua = req ? req.headers?.['user-agent'] || '' : '';
  return {
    ipAddress: String(ip).split(',')[0].trim(),
    userAgent: String(ua).slice(0, 255)
  };
};

/**
 * @param {unknown} actorId
 * @param {AuditRequest | null | undefined} req
 * @returns {string | null}
 */
const resolveActorId = (actorId, req) => {
  const id = actorId || req?.user?._id;
  return id ? String(id) : null;
};

/**
 * @param {string} actorRole
 * @param {AuditRequest | null | undefined} req
 * @returns {string}
 */
const resolveActorRole = (actorRole, req) =>
  actorRole !== 'ANONYMOUS' ? actorRole : req?.user?.role || 'ANONYMOUS';

/**
 * @param {{
 *   req?: AuditRequest | null,
 *   actorId?: unknown,
 *   actorEmail?: string | null,
 *   actorRole?: string
 * }} params
 */
const resolveActorFields = ({ req, actorId, actorEmail, actorRole = 'ANONYMOUS' }) => ({
  actorId: resolveActorId(actorId, req),
  actorEmail: actorEmail || req?.user?.email || null,
  actorRole: resolveActorRole(actorRole, req)
});

/**
 * @param {number} seq
 * @returns {Promise<string>}
 */
const fetchPreviousHash = async (seq) => {
  if (seq <= 1) return GENESIS_HASH;
  const prevEntry = await AuditLog.findOne({ seq: { $lt: seq } })
    .sort({ seq: -1 })
    .select('entryHash')
    .lean();
  return prevEntry?.entryHash || GENESIS_HASH;
};

/**
 * @param {{
 *   req?: AuditRequest | null,
 *   action: string,
 *   actorId?: unknown,
 *   actorEmail?: string | null,
 *   actorRole?: string,
 *   targetResource?: string | null,
 *   status?: string,
 *   details?: Record<string, unknown>
 * }} params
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
    logger.error(
      { err: err instanceof Error ? err.message : String(err), action },
      'Failed to write audit log entry'
    );
  }
};
