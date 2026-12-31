import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import {
  decodeBase32,
  decryptTotpSecret,
  encryptTotpSecret,
  generateHotp
} from '../utils/totpCrypto.js';

export { decryptTotpSecret, encryptTotpSecret };

const TOTP_STEP_SECONDS = 30;
const TOTP_WINDOW = 1; // ±1 step (~90s total tolerance)
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
const constantTimeEqualText = (a, b) => {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * @param {number} step
 * @param {number | null | undefined} lastUsedStep
 * @returns {boolean}
 */
const isTotpStepEligible = (step, lastUsedStep) =>
  step >= 0 && !(typeof lastUsedStep === 'number' && step <= lastUsedStep);

/**
 * @param {Uint8Array} secretBuf
 * @param {string} normalizedCode
 * @param {number} currentStep
 * @param {number | null | undefined} lastUsedStep
 * @returns {number | null}
 */
const findMatchingTotpStep = (secretBuf, normalizedCode, currentStep, lastUsedStep) => {
  for (let offset = -TOTP_WINDOW; offset <= TOTP_WINDOW; offset += 1) {
    const step = currentStep + offset;
    if (!isTotpStepEligible(step, lastUsedStep)) continue;
    const expected = generateHotp(secretBuf, step);
    if (constantTimeEqualText(expected, normalizedCode)) {
      return step;
    }
  }
  return null;
};

/**
 * @param {string} secretBase32
 * @param {string} code
 * @param {number | null | undefined} lastUsedStep
 * @param {number} [nowMs]
 * @returns {{ valid: true, step: number } | { valid: false, reason: string }}
 */
const verifyTotpAgainstSecret = (secretBase32, code, lastUsedStep, nowMs = Date.now()) => {
  const normalizedCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalizedCode)) {
    return { valid: false, reason: 'Invalid TOTP format' };
  }

  const secretBuf = decodeBase32(secretBase32);
  if (!secretBuf || secretBuf.length === 0) {
    return { valid: false, reason: 'Malformed TOTP secret' };
  }

  const currentStep = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const matchedStep = findMatchingTotpStep(secretBuf, normalizedCode, currentStep, lastUsedStep);
  if (matchedStep === null) {
    return { valid: false, reason: 'TOTP mismatch or replayed code' };
  }

  return { valid: true, step: matchedStep };
};

/**
 * @param {{ adminId?: unknown, email?: string }} params
 * @returns {Record<string, string> | null}
 */
const resolveAgentQuery = ({ adminId, email }) => {
  if (adminId && OBJECT_ID_REGEX.test(String(adminId).trim())) {
    return { _id: String(adminId).trim() };
  }
  if (email) {
    return { email: String(email).trim().toLowerCase() };
  }
  return null;
};

/**
 * @param {{
 *   isVerified?: boolean,
 *   lockUntil?: Date | string | null,
 *   totpEnabled?: boolean,
 *   totpSecretEncrypted?: string | null
 * }} agent
 * @param {string | undefined} totpCode
 * @returns {string | null}
 */
const checkAgentTotpPreconditions = (agent, totpCode) => {
  if (agent.isVerified === false) {
    return 'Agent account is not verified';
  }
  if (agent.lockUntil && new Date(agent.lockUntil) > new Date()) {
    return 'Agent account locked';
  }
  if (!totpCode) {
    return 'No step-up factor provided';
  }
  if (!agent.totpEnabled || !agent.totpSecretEncrypted) {
    return 'TOTP not enrolled';
  }
  return null;
};

/**
 * Verifies TOTP step-up for an AuthorizedAgent.
 * Returns { ok: true, adminId, method } or { ok: false, reason }.
 * @param {{ adminId?: unknown, email?: string, totpCode?: string }} params
 */
export const verifyAdminStepUp = async ({ adminId, email, totpCode }) => {
  const filter = resolveAgentQuery({ adminId, email });
  if (!filter) {
    return { ok: false, reason: 'Missing admin identity' };
  }

  const agent = await AuthorizedAgent.findOne(filter)
    .select('+totpSecretEncrypted +lastUsedTotpStep')
    .lean();

  if (!agent) {
    return { ok: false, reason: 'AuthorizedAgent not found' };
  }

  const preconditionError = checkAgentTotpPreconditions(agent, totpCode);
  if (preconditionError) {
    return { ok: false, reason: preconditionError };
  }

  const secretBase32 = decryptTotpSecret(agent.totpSecretEncrypted);
  if (!secretBase32) {
    return { ok: false, reason: 'Unable to decrypt TOTP secret' };
  }

  const check = verifyTotpAgainstSecret(secretBase32, /** @type {string} */ (totpCode), agent.lastUsedTotpStep);
  if (!check.valid) {
    return { ok: false, reason: check.reason };
  }

  // Atomic replay guard: only succeeds if lastUsedTotpStep is still older than check.step
  const updated = await AuthorizedAgent.findOneAndUpdate(
    {
      _id: agent._id,
      $or: [{ lastUsedTotpStep: null }, { lastUsedTotpStep: { $lt: check.step } }]
    },
    {
      $set: { lastUsedTotpStep: check.step }
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    return { ok: false, reason: 'TOTP step already consumed' };
  }

  return { ok: true, adminId: agent._id, method: 'totp' };
};
