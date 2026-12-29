import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1; // ±1 step (~90s total tolerance)
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

/**
 * @param {unknown} input
 * @returns {Uint8Array | null}
 */
const decodeBase32 = (input) => {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');

  if (!cleaned) return null;

  let bits = 0;
  let value = 0;
  const bytes = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
};

/**
 * @param {Uint8Array} secretBuffer
 * @param {number} counter
 * @returns {string}
 */
const generateHotp = (secretBuffer, counter) => {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = crypto.createHmac('sha1', secretBuffer).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
};

const getEncryptionKey = () => {
  const raw = (process.env.MFA_ENCRYPTION_KEY || '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  return crypto.createHash('sha256').update(raw).digest();
};

/**
 * Expected format: "<ivHex>:<authTagHex>:<cipherTextHex>"
 * @param {unknown} payload
 * @returns {string | null}
 */
export const decryptTotpSecret = (payload) => {
  if (!payload || typeof payload !== 'string') return null;
  const key = getEncryptionKey();
  if (!key) return null;

  const parts = payload.split(':');
  if (parts.length !== 3) return null;

  const [ivHex, tagHex, cipherHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const cipherText = Buffer.from(cipherHex, 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const plain = Buffer.concat([decipher.update(cipherText), decipher.final()]).toString('utf8');
  return plain.trim();
};

/**
 * @param {string} base32Secret
 * @returns {string}
 */
export const encryptTotpSecret = (base32Secret) => {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('MFA_ENCRYPTION_KEY is not configured.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(base32Secret).trim(), 'utf8'),
    cipher.final()
  ]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
};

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
 *   lockUntil?: Date | string | null,
 *   totpEnabled?: boolean,
 *   totpSecretEncrypted?: string | null
 * }} agent
 * @param {string | undefined} totpCode
 * @returns {string | null}
 */
const checkAgentTotpPreconditions = (agent, totpCode) => {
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
