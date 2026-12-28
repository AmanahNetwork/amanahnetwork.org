import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const WebAuthnCredentialSchema = new mongoose.Schema(
  {
    credentialId: { type: String, required: true },
    publicKey: { type: String, required: true },
    counter: { type: Number, default: 0 },
    transports: { type: [String], default: [] },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const AuthorizedAgentSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },

  // KYC Details
  kyc: {
    type: Object,
    default: {}
  },

  // Permissions (RBAC)
  permissions: { type: [String], default: ['TRANSFER'] },

  // Step-up MFA (TOTP + WebAuthn + single-use recovery codes)
  totpEnabled: { type: Boolean, default: false },
  totpSecretEncrypted: { type: String, default: null, select: false },
  lastUsedTotpStep: { type: Number, default: null, select: false },
  totpRecoveryCodeHashes: { type: [String], default: [], select: false },
  webauthnCredentials: { type: [WebAuthnCredentialSchema], default: [] },
  webauthnChallenge: { type: String, default: null, select: false },

  tokenVersion: { type: Number, default: 0 },
  isVerified: { type: Boolean, default: false },
  failedLoginAttempts: { type: Number, default: 0 },
  lockUntil: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now }
});

AuthorizedAgentSchema.index({ isVerified: 1 });

AuthorizedAgentSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

const AuthorizedAgent =
  mongoose.models.AuthorizedAgent || mongoose.model('AuthorizedAgent', AuthorizedAgentSchema);
export default AuthorizedAgent;
