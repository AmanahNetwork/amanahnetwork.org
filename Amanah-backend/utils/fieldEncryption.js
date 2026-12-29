// @ts-check
import crypto from 'crypto';

const PREFIX_V1 = 'enc:v1:';
const PREFIX_V2 = 'enc:v2:';
const NON_PROD_FALLBACK_KEY = 'dev-only-field-encryption-key-not-for-prod';

/**
 * @param {string} raw
 * @returns {NodeBuffer}
 */
const normalizeKeyMaterial = (raw) => {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  return crypto.createHash('sha256').update(raw).digest();
};

/** @returns {Record<string, string>} */
const parseKeyRingJson = () => {
  const rawJson = (process.env.PII_ENCRYPTION_KEYS_JSON || '').trim();
  if (!rawJson) return {};
  const parsed = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('PII_ENCRYPTION_KEYS_JSON must be a JSON object mapping kid -> key.');
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === 'string' && v.trim() && /^[a-zA-Z0-9_-]{1,32}$/.test(k)) {
      out[k] = v.trim();
    }
  }
  return out;
};

/** @returns {NodeBuffer} */
const getLegacyKey = () => {
  const raw = (process.env.PII_ENCRYPTION_KEY || process.env.MFA_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('PII_ENCRYPTION_KEY or MFA_ENCRYPTION_KEY is required in production.');
    }
    const devSeed = (process.env.OTP_SECRET || '').trim() || NON_PROD_FALLBACK_KEY;
    return crypto.createHash('sha256').update(devSeed).digest();
  }
  return normalizeKeyMaterial(raw);
};

/**
 * @param {string | undefined} kid
 * @returns {NodeBuffer}
 */
const getKeyById = (kid) => {
  if (!kid) return getLegacyKey();
  const ring = parseKeyRingJson();
  const raw = Object.prototype.hasOwnProperty.call(ring, kid) ? ring[kid] : '';
  if (!raw) {
    throw new Error(`Encryption key id "${kid}" not found in PII_ENCRYPTION_KEYS_JSON.`);
  }
  return normalizeKeyMaterial(raw);
};

/** @param {unknown} value */
export const isEncryptedField = (value) =>
  typeof value === 'string' && (value.startsWith(PREFIX_V1) || value.startsWith(PREFIX_V2));

/**
 * @param {string} plainText
 * @param {string | undefined} [kidOverride]
 */
const encryptWithKey = (plainText, kidOverride) => {
  const activeKid = (kidOverride || process.env.PII_ENCRYPTION_ACTIVE_KID || '').trim();
  const key = activeKid ? getKeyById(activeKid) : getLegacyKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const tuple = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  return activeKid ? `${PREFIX_V2}${activeKid}:${tuple}` : `${PREFIX_V1}${tuple}`;
};

/** @param {unknown} plainText */
export const encryptField = (plainText) => {
  if (plainText === null || plainText === undefined) return plainText;
  const str = String(plainText).trim();
  if (!str) return str;
  if (isEncryptedField(str)) return str;
  return encryptWithKey(str);
};

/**
 * @param {NodeBuffer} key
 * @param {string} ivHex
 * @param {string} tagHex
 * @param {string} cipherHex
 */
const decipherTuple = (key, ivHex, tagHex, cipherHex) => {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString(
    'utf8'
  );
};

/** @param {unknown} payload */
export const decryptField = (payload) => {
  if (!payload || typeof payload !== 'string') return '';
  if (!isEncryptedField(payload)) return payload;

  if (payload.startsWith(PREFIX_V2)) {
    const parts = payload.slice(PREFIX_V2.length).split(':');
    if (parts.length !== 4) throw new Error('Malformed v2 encrypted field payload.');
    const [kid, ivHex, tagHex, cipherHex] = parts;
    return decipherTuple(getKeyById(kid), ivHex, tagHex, cipherHex);
  }
  const parts = payload.slice(PREFIX_V1.length).split(':');
  if (parts.length !== 3) throw new Error('Malformed encrypted field payload.');
  const [ivHex, tagHex, cipherHex] = parts;
  return decipherTuple(getLegacyKey(), ivHex, tagHex, cipherHex);
};

/**
 * Decrypts a v1 or older v2 field and re-encrypts it under targetKid.
 * @param {unknown} payload
 * @param {string} targetKid
 * @returns {string}
 */
export const rotateEncryptedField = (payload, targetKid) => {
  const plain = decryptField(payload);
  if (!plain) return '';
  return encryptWithKey(plain, targetKid);
};

/** @param {unknown} accountNumber */
export const extractLast4 = (accountNumber) => {
  const digits = String(accountNumber ?? '').replace(/\D/g, '');
  if (digits.length < 4) return '';
  return digits.slice(-4);
};
