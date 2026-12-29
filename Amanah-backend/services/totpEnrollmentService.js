import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { encryptTotpSecret } from './mfaService.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const generateBase32Secret = (byteLength = 20) => {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }

  return output;
};

/**
 * @param {{ secretBase32: string, email: string, issuer?: string }} params
 * @returns {string}
 */
export const buildOtpAuthUri = ({ secretBase32, email, issuer = getOrgConfig().totpIssuer }) => {
  const cleanEmail = String(email || '')
    .trim()
    .toLowerCase();
  const label = encodeURIComponent(`${issuer}:${cleanEmail}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return `otpauth://totp/${label}?${params.toString()}`;
};

/**
 * @param {{ email: string, secretBase32?: string, issuer?: string }} params
 */
export const enrollAgentTotp = async ({
  email,
  secretBase32,
  issuer = getOrgConfig().totpIssuer
}) => {
  const normalizedEmail = String(email || '')
    .trim()
    .toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Agent email is required for TOTP enrollment.');
  }

  const secret = (secretBase32 || generateBase32Secret(20)).replace(/\s+/g, '').toUpperCase();
  const totpSecretEncrypted = encryptTotpSecret(secret);

  const agent = await AuthorizedAgent.findOneAndUpdate(
    { email: normalizedEmail },
    {
      $set: {
        totpEnabled: true,
        totpSecretEncrypted,
        lastUsedTotpStep: null
      }
    },
    { returnDocument: 'after' }
  ).lean();

  if (!agent) {
    throw new Error(`AuthorizedAgent not found for ${normalizedEmail}`);
  }

  return {
    adminId: agent._id,
    email: agent.email,
    totpEnabled: agent.totpEnabled,
    secretBase32: secret,
    otpauthUri: buildOtpAuthUri({ secretBase32: secret, email: agent.email, issuer })
  };
};
