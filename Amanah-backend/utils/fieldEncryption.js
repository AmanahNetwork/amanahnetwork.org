// @ts-check
import crypto from 'crypto';

const PREFIX = 'enc:v1:';
const NON_PROD_FALLBACK_KEY = 'dev-only-field-encryption-key-not-for-prod';

const getFieldEncryptionKey = () => {
  const raw = (process.env.PII_ENCRYPTION_KEY || process.env.MFA_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('PII_ENCRYPTION_KEY or MFA_ENCRYPTION_KEY is required in production.');
    }
    const devSeed = (process.env.OTP_SECRET || '').trim() || NON_PROD_FALLBACK_KEY;
    return crypto.createHash('sha256').update(devSeed).digest();
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  return crypto.createHash('sha256').update(raw).digest();
};

/** @param {unknown} value */
export const isEncryptedField = (value) => typeof value === 'string' && value.startsWith(PREFIX);

/** @param {unknown} plainText */
export const encryptField = (plainText) => {
  if (plainText === null || plainText === undefined) return plainText;
  const str = String(plainText).trim();
  if (!str) return str;
  if (isEncryptedField(str)) return str;

  const key = getFieldEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
};

/** @param {unknown} payload */
export const decryptField = (payload) => {
  if (!payload || typeof payload !== 'string') return '';
  if (!isEncryptedField(payload)) return payload;

  const parts = payload.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted field payload.');
  }
  const [ivHex, tagHex, cipherHex] = parts;
  const key = getFieldEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString(
    'utf8'
  );
};

/** @param {unknown} accountNumber */
export const extractLast4 = (accountNumber) => {
  const digits = String(accountNumber ?? '').replace(/\D/g, '');
  if (digits.length < 4) return '';
  return digits.slice(-4);
};
