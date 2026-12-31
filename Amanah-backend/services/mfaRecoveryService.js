import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';

const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const DEFAULT_CODE_COUNT = 10;
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

const getRecoveryHmacKey = () => {
  const raw = (process.env.MFA_ENCRYPTION_KEY || process.env.JWT_SECRET || '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MFA_ENCRYPTION_KEY or JWT_SECRET is required in production.');
    }
    return 'dev-only-recovery-hmac-key-not-for-prod';
  }
  return raw;
};

/**
 * @param {unknown} code
 * @returns {string}
 */
const normalizeRecoveryCode = (code) =>
  String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/**
 * @param {unknown} code
 * @returns {string}
 */
const hashRecoveryCode = (code) => {
  const normalized = normalizeRecoveryCode(code);
  return crypto
    .createHmac('sha256', getRecoveryHmacKey())
    .update(`mfa-recovery:${normalized}`)
    .digest('hex');
};

const generateSingleCode = () => {
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
};

const generateRecoveryCodes = (count = DEFAULT_CODE_COUNT) => {
  const codes = new Set();
  while (codes.size < count) {
    codes.add(generateSingleCode());
  }
  return Array.from(codes);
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
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
const constantTimeHexEqual = (a, b) => {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * @param {{ adminId?: unknown, email?: string, count?: number }} params
 */
export const issueAgentRecoveryCodes = async ({ adminId, email, count = DEFAULT_CODE_COUNT }) => {
  const filter = resolveAgentQuery({ adminId, email });
  if (!filter) {
    return { ok: false, reason: 'Missing admin identity' };
  }
  const codes = generateRecoveryCodes(count);
  const hashes = codes.map(hashRecoveryCode);

  const updated = await AuthorizedAgent.findOneAndUpdate(
    filter,
    { $set: { totpRecoveryCodeHashes: hashes } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    return { ok: false, reason: 'AuthorizedAgent not found' };
  }
  return { ok: true, adminId: updated._id, recoveryCodes: codes, count: codes.length };
};

/**
 * @param {{ lockUntil?: Date | string | null }} agent
 * @returns {boolean}
 */
const isAgentLocked = (agent) => Boolean(agent.lockUntil && new Date(agent.lockUntil) > new Date());

/**
 * Checks every stored hash without early exit so matching stays constant-time.
 * @param {string[]} stored
 * @param {string} normalized
 * @returns {string | null}
 */
const findMatchingRecoveryHash = (stored, normalized) => {
  const candidateHash = hashRecoveryCode(normalized);
  let matchedHash = null;
  for (const h of stored) {
    if (constantTimeHexEqual(h, candidateHash)) {
      matchedHash = h;
    }
  }
  return matchedHash;
};

/**
 * @param {unknown} hashes
 * @returns {number}
 */
const countRemainingCodes = (hashes) => (Array.isArray(hashes) ? hashes.length : 0);

/**
 * @param {{ adminId?: unknown, email?: string, recoveryCode: string }} params
 */
export const consumeRecoveryCode = async ({ adminId, email, recoveryCode }) => {
  const filter = resolveAgentQuery({ adminId, email });
  if (!filter) {
    return { ok: false, reason: 'Missing admin identity' };
  }
  const normalized = normalizeRecoveryCode(recoveryCode);
  if (normalized.length !== 8) {
    return { ok: false, reason: 'Invalid recovery code format' };
  }

  const agent = await AuthorizedAgent.findOne(filter).select('+totpRecoveryCodeHashes').lean();

  if (!agent) {
    return { ok: false, reason: 'AuthorizedAgent not found' };
  }
  if (agent.isVerified === false) {
    return { ok: false, reason: 'Agent account is not verified' };
  }
  if (isAgentLocked(agent)) {
    return { ok: false, reason: 'Agent account locked' };
  }

  const stored = Array.isArray(agent.totpRecoveryCodeHashes) ? agent.totpRecoveryCodeHashes : [];
  if (stored.length === 0) {
    return { ok: false, reason: 'No recovery codes configured' };
  }

  const matchedHash = findMatchingRecoveryHash(stored, normalized);
  if (!matchedHash) {
    return { ok: false, reason: 'Invalid recovery code' };
  }

  // Atomic single-use removal so concurrent replays cannot reuse the same code.
  const updated = await AuthorizedAgent.findOneAndUpdate(
    { _id: agent._id, totpRecoveryCodeHashes: matchedHash },
    { $pull: { totpRecoveryCodeHashes: matchedHash } },
    { returnDocument: 'after', projection: { totpRecoveryCodeHashes: 1 } }
  ).lean();

  if (!updated) {
    return { ok: false, reason: 'Recovery code already consumed' };
  }

  const remainingCodes = countRemainingCodes(updated.totpRecoveryCodeHashes);
  return { ok: true, adminId: agent._id, method: 'recovery_code', remainingCodes };
};
