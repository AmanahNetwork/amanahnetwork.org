import AidRequest from '../models/AidRequest.js';
import { connectDB } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { recordAudit } from '../utils/auditLogger.js';
import { escapeHtml } from '../utils/security.js';
import { AID_REQUEST_WORKFLOW, assertTransition } from '../services/stateMachine.js';
import { renderOfficialEmailHtml, sendMailHelper } from '../services/mailService.js';
import logger from '../utils/logger.js';

/**
 * @param {Record<string, unknown> | undefined} query
 * @param {{ defaultLimit?: number, maxLimit?: number }} [opts]
 */
export const parsePagination = (query, { defaultLimit = 50, maxLimit = 200 } = {}) => {
  const page = Math.max(1, Number.parseInt(String(query?.page ?? ''), 10) || 1);
  const limit = Math.min(
    maxLimit,
    Math.max(1, Number.parseInt(String(query?.limit ?? ''), 10) || defaultLimit)
  );
  return { page, limit, skip: (page - 1) * limit };
};

/**
 * @param {Record<string, unknown>} updated
 * @param {string} toStatus
 * @param {string} [note]
 */
const notifyBeneficiaryStatus = async (updated, toStatus, note) => {
  if (!updated.beneficiaryEmail) return;
  try {
    const org = getOrgConfig();
    const safeTitle = escapeHtml(updated.projectTitle);
    const safeStatus = escapeHtml(toStatus.replace(/_/g, ' '));
    const safeNote = note ? `<p><strong>Note:</strong> ${escapeHtml(note)}</p>` : '';
    await sendMailHelper({
      to: String(updated.beneficiaryEmail),
      subject: `Aid Request Status Update (${toStatus}) - ${org.name}`,
      html: renderOfficialEmailHtml({
        title: `Aid Request Update - ${org.name}`,
        preheader: `Your request "${updated.projectTitle}" moved to ${toStatus}.`,
        contentHtml: `<h2 style="color:${escapeHtml(org.primaryColor)};margin-top:0;">Status Updated: ${safeStatus}</h2><p>Your request for <strong>${safeTitle}</strong> is now <strong>${safeStatus}</strong>.</p>${safeNote}`
      }),
      text: `Your aid request "${updated.projectTitle}" moved to ${toStatus}.${note ? ` Note: ${note}` : ''}`
    });
  } catch (mailErr) {
    logger.error(
      { err: mailErr instanceof Error ? mailErr.message : mailErr },
      'Aid request status email warning'
    );
  }
};

/**
 * @param {Record<string, unknown>} current
 * @param {string} idempotencyKey
 */
const findReplayEvent = (current, idempotencyKey) => {
  if (!idempotencyKey || !Array.isArray(current.history)) return null;
  const history = /** @type {Array<Record<string, unknown>>} */ (current.history);
  return history.find((h) => h.idempotencyKey === idempotencyKey) || null;
};

/**
 * @param {{
 *   current: Record<string, unknown>,
 *   toStatus: string,
 *   note: string,
 *   user?: AuthPrincipal,
 *   linkedTransferId?: string,
 *   now: Date
 * }} params
 */
const buildTransitionFields = ({ current, toStatus, note, user, linkedTransferId, now }) => ({
  status: toStatus,
  statusChangedAt: now,
  slaEscalatedAt: null,
  decisionNote: note || current.decisionNote || '',
  decidedBy: user?.email || (user?._id ? String(user._id) : null),
  ...(linkedTransferId ? { linkedTransferId } : {})
});

/**
 * @param {{
 *   id: string,
 *   current: Record<string, unknown>,
 *   toStatus: string,
 *   actorRole: string,
 *   note: string,
 *   idempotencyKey: string,
 *   linkedTransferId?: string,
 *   user?: AuthPrincipal
 * }} params
 */
const applyAtomicTransition = async ({
  id,
  current,
  toStatus,
  actorRole,
  note,
  idempotencyKey,
  linkedTransferId,
  user
}) => {
  const now = new Date();
  const event = {
    from: current.status,
    to: toStatus,
    actorId: user?._id ? String(user._id) : null,
    actorRole,
    note,
    idempotencyKey: idempotencyKey || null,
    at: now
  };
  return AidRequest.findOneAndUpdate(
    { _id: { $eq: String(id) }, status: { $eq: String(current.status) } },
    {
      $set: buildTransitionFields({ current, toStatus, note, user, linkedTransferId, now }),
      $push: { history: event }
    },
    { returnDocument: 'after' }
  ).lean();
};

/** @param {HttpRequest} req */
export const extractTransitionKey = (req) =>
  String(req.headers['idempotency-key'] || req.validatedBody?.idempotencyKey || '')
    .trim()
    .slice(0, 128);

/**
 * @param {{
 *   req: HttpRequest,
 *   id: string,
 *   toStatus: string,
 *   note: string,
 *   linkedTransferId?: string,
 *   idempotencyKey: string
 * }} params
 */
export const executeTransitionRequest = async ({
  req,
  id,
  toStatus,
  note,
  linkedTransferId,
  idempotencyKey
}) => {
  await connectDB();
  const current = await AidRequest.findOne({ _id: { $eq: String(id) } }).lean();
  if (!current) return { status: 404, body: { error: 'Aid request not found.' } };

  const replayed = findReplayEvent(current, idempotencyKey);
  if (replayed) {
    return {
      status: 200,
      body: {
        idempotent: true,
        requestId: current._id,
        status: current.status,
        transition: replayed
      }
    };
  }

  const actorRole = String(req.user?.role || '').toUpperCase();
  const check = assertTransition(AID_REQUEST_WORKFLOW, current.status, toStatus, actorRole);
  if (!check.ok) {
    return {
      status: check.code === 'FORBIDDEN_ROLE' ? 403 : 409,
      body: { error: check.error, code: check.code }
    };
  }

  const updated = await applyAtomicTransition({
    id,
    current,
    toStatus,
    actorRole,
    note,
    idempotencyKey,
    linkedTransferId,
    user: req.user
  });
  if (!updated) {
    return {
      status: 409,
      body: { error: 'Aid request state changed concurrently. Refresh and retry.' }
    };
  }

  await recordAudit({
    req,
    action: 'AID_REQUEST_TRANSITION',
    actorId: req.user?._id,
    actorEmail: req.user?.email,
    actorRole,
    targetResource: String(updated._id),
    status: 'SUCCESS',
    details: { from: current.status, to: toStatus, note }
  });
  await notifyBeneficiaryStatus(updated, toStatus, note);
  return {
    status: 200,
    body: {
      requestId: updated._id,
      from: current.status,
      status: updated.status,
      statusChangedAt: updated.statusChangedAt
    }
  };
};
