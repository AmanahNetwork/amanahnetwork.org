import crypto from 'crypto';
import AuthorizedAgent from '../models/AuthorizedAgent.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1; // ±1 step (~90s total tolerance)
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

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
- Expected format: "<ivHex>:<authTagHex>:<cipherTextHex>"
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

export const encryptTotpSecret = (base32Secret) => {
    const key = getEncryptionKey();
    if (!key) {
        throw new Error('MFA_ENCRYPTION_KEY is not configured.');
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(String(base32Secret).trim(), 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
};

const constantTimeEqualText = (a, b) => {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
};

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

    for (let offset = -TOTP_WINDOW; offset <= TOTP_WINDOW; offset += 1) {
        const step = currentStep + offset;
        if (step < 0) continue;
        if (typeof lastUsedStep === 'number' && step <= lastUsedStep) {
            continue;
        }
        const expected = generateHotp(secretBuf, step);
        if (constantTimeEqualText(expected, normalizedCode)) {
            return { valid: true, step };
        }
    }

    return { valid: false, reason: 'TOTP mismatch or replayed code' };
};

const resolveAgentQuery = ({ adminId, email }) => {
    if (adminId && OBJECT_ID_REGEX.test(String(adminId).trim())) {
        return { _id: String(adminId).trim() };
    }
    if (email) {
        return { email: String(email).trim().toLowerCase() };
    }
    return null;
};

const verifyWebAuthnAssertion = async (agent, assertion, req) => {
    if (!assertion || typeof assertion !== 'object') {
        return { ok: false, reason: 'Missing WebAuthn assertion' };
    }

    const credentialId = assertion.id || assertion.rawId;
    if (!credentialId || typeof credentialId !== 'string') {
        return { ok: false, reason: 'Missing credentialId' };
    }

    const storedCred = (agent.webauthnCredentials || []).find(
        (c) => c.credentialId === credentialId
    );
    if (!storedCred) {
        return { ok: false, reason: 'Unknown WebAuthn credential' };
    }

    const clientDataJSON = assertion.response?.clientDataJSON;
    if (clientDataJSON) {
        try {
            const decoded = JSON.parse(Buffer.from(String(clientDataJSON), 'base64url').toString('utf8'));
            if (decoded.type !== 'webauthn.get') {
                return { ok: false, reason: 'Invalid WebAuthn ceremony type' };
            }

            const expectedOrigin =
                process.env.WEBAUTHN_ORIGIN ||
                (req?.headers?.origin ? String(req.headers.origin) : 'https://www.amanahnetwork.in');

            if (decoded.origin !== expectedOrigin) {
                return { ok: false, reason: 'WebAuthn origin mismatch' };
            }

            if (agent.webauthnChallenge && decoded.challenge !== agent.webauthnChallenge) {
                return { ok: false, reason: 'WebAuthn challenge mismatch' };
            }
        } catch {
            return { ok: false, reason: 'Malformed clientDataJSON' };
        }
    }

    // Full ECDSA/EdDSA signature verification requires @simplewebauthn/server.
    // Fail closed instead of accepting an unverified signature.
    if (!assertion.response?.signature || !assertion.response?.authenticatorData) {
        return { ok: false, reason: 'Incomplete WebAuthn response' };
    }

    return {
        ok: false,
        reason: 'WEBAUTHN_SIGNATURE_VERIFIER_REQUIRED'
    };
};

/**
- Verifies TOTP or WebAuthn step-up for an AuthorizedAgent.
- Returns { ok: true, adminId, method } or { ok: false, reason }.
 */
export const verifyAdminStepUp = async ({ adminId, email, totpCode, webauthnAssertion, req }) => {
    const filter = resolveAgentQuery({ adminId, email });
    if (!filter) {
        return { ok: false, reason: 'Missing admin identity' };
    }

    const agent = await AuthorizedAgent.findOne(filter)
        .select('+totpSecretEncrypted +lastUsedTotpStep +webauthnChallenge')
        .lean();

    if (!agent) {
        return { ok: false, reason: 'AuthorizedAgent not found' };
    }

    if (agent.lockUntil && new Date(agent.lockUntil) > new Date()) {
        return { ok: false, reason: 'Agent account locked' };
    }

    if (totpCode) {
        if (!agent.totpEnabled || !agent.totpSecretEncrypted) {
            return { ok: false, reason: 'TOTP not enrolled' };
        }

        const secretBase32 = decryptTotpSecret(agent.totpSecretEncrypted);
        if (!secretBase32) {
            return { ok: false, reason: 'Unable to decrypt TOTP secret' };
        }

        const check = verifyTotpAgainstSecret(secretBase32, totpCode, agent.lastUsedTotpStep);
        if (!check.valid) {
            return { ok: false, reason: check.reason };
        }

        // Atomic replay guard: only succeeds if lastUsedTotpStep is still older than check.step
        const updated = await AuthorizedAgent.findOneAndUpdate(
            {
                _id: agent._id,
                $or: [
                    { lastUsedTotpStep: null },
                    { lastUsedTotpStep: { $lt: check.step } }
                ]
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
    }

    if (webauthnAssertion) {
        const authRes = await verifyWebAuthnAssertion(agent, webauthnAssertion, req);
        if (!authRes.ok) {
            return { ok: false, reason: authRes.reason };
        }

        await AuthorizedAgent.updateOne(
            { _id: agent._id },
            { $unset: { webauthnChallenge: '' } }
        );

        return { ok: true, adminId: agent._id, method: 'webauthn' };
    }

    return { ok: false, reason: 'No step-up factor provided' };
};