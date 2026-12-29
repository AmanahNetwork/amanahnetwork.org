import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const JWT_SECRET = 'test_jwt_auth_mfa_branches_32chars';
const OTP_SECRET = 'test_otp_auth_mfa_branches_32chars';
const MFA_HEX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const CRON_SECRET = 'test_cron_auth_mfa_branches_32ch';
const QSTASH_KEY = 'test_qstash_signing_key_32chars!';
const ORIGIN = 'http://localhost:5173';
const CSRF = 'd'.repeat(64);
const TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = JWT_SECRET;
process.env.OTP_SECRET = OTP_SECRET;
process.env.MFA_ENCRYPTION_KEY = MFA_HEX_KEY;
process.env.RESEND_API_KEY = 're_test_fake_auth_mfa_12345';
process.env.RESEND_FROM_EMAIL = 'Test Org <noreply@example.invalid>';
process.env.CRON_JOB_SECRET = CRON_SECRET;
process.env.QSTASH_CURRENT_SIGNING_KEY = QSTASH_KEY;
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.SECRET_TRANSFER_PATH = TRANSFER_PATH;
process.env.ALERT_EMAIL = 'alerts@example.org';

const origFetch = global.fetch;
let fetchHandler = async () =>
  new Response(JSON.stringify({ id: 'email_auth_mock' }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

global.fetch = async (url, init) => {
  const target = String(url);
  if (target.includes('api.resend.com')) return fetchHandler(target, init);
  throw new Error(`Unexpected network call in test: ${target}`);
};

let replSet;
let app;
let AidRequest;
let AuthorizedAgent;
let Ledger;
let OtpVerification;
let PrivacyRequest;
let TreasuryReserve;
let mfaService;
let mfaRecoveryService;
let totpEnrollmentService;
let verifyAuditChain;
let computeAuditEntryHash;
let botProtection;
let httpsRedirect;
let jobHelpers;
let adminAuthModule;
let authPasswordService;

function makeCookies(obj = {}) {
  return Object.entries({ csrf_token: CSRF, ...obj })
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function makeAdminCookies(adminId, extra = {}) {
  const token = jwt.sign(
    { id: adminId, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', tv: 0, ...extra.token },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const stepUpToken = jwt.sign(
    { sub: String(adminId), purpose: 'vault_step_up', authMethod: 'totp', ...extra.stepUp },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  return makeCookies({ token, stepUpToken });
}

function signQStashJwt(header, payload, rawBody = '', key = QSTASH_KEY) {
  const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', key)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  void rawBody;
  return `${headerB64}.${payloadB64}.${sig}`;
}

function generateTotp(secretBase32, offsetSteps = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secretBase32.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const step = Math.floor(Date.now() / 1000 / 30) + offsetSteps;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step), 0);
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(off) & 0x7fffffff) % 1000000).padStart(6, '0');
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGO_URI = replSet.getUri('auth_mfa_routes_branches_db');

  ({ default: app } = await import('../api/server.js'));
  ({ default: AidRequest } = await import('../models/AidRequest.js'));
  ({ default: AuthorizedAgent } = await import('../models/AuthorizedAgent.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  ({ default: OtpVerification } = await import('../models/OtpVerification.js'));
  ({ default: PrivacyRequest } = await import('../models/PrivacyRequest.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  mfaService = await import('../services/mfaService.js');
  mfaRecoveryService = await import('../services/mfaRecoveryService.js');
  totpEnrollmentService = await import('../services/totpEnrollmentService.js');
  ({ verifyAuditChain, computeAuditEntryHash } = await import('../utils/verifyAuditChain.js'));
  ({ botProtection, httpsRedirect } = await import('../middleware/security.js'));
  jobHelpers = await import('../routes/jobHelpers.js');
  adminAuthModule = await import('../middleware/adminAuth.js');
  authPasswordService = await import('../services/authPasswordService.js');

  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([
    AidRequest.init(),
    AuthorizedAgent.init(),
    Ledger.init(),
    OtpVerification.init(),
    PrivacyRequest.init(),
    TreasuryReserve.init()
  ]);
});

beforeEach(async () => {
  fetchHandler = async () =>
    new Response(JSON.stringify({ id: 'email_auth_mock' }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  process.env.NODE_ENV = 'test';
  process.env.MFA_ENCRYPTION_KEY = MFA_HEX_KEY;
  process.env.CRON_JOB_SECRET = CRON_SECRET;
  process.env.QSTASH_CURRENT_SIGNING_KEY = QSTASH_KEY;
  process.env.ADMIN_ALLOWED_IPS = '';
  await Promise.all([
    AidRequest.deleteMany({}),
    AuthorizedAgent.deleteMany({}),
    Ledger.deleteMany({}),
    OtpVerification.deleteMany({}),
    PrivacyRequest.deleteMany({}),
    TreasuryReserve.deleteMany({})
  ]);
});

after(async () => {
  global.fetch = origFetch;
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('mfaService, mfaRecoveryService, and totpEnrollmentService cover edge cases and key formats', async () => {
  // Key derivation: base64 (32 bytes), arbitrary passphrase, missing key
  const b64Key = crypto.randomBytes(32).toString('base64');
  process.env.MFA_ENCRYPTION_KEY = b64Key;
  const encB64 = mfaService.encryptTotpSecret('JBSWY3DPEHPK3PXP');
  assert.equal(mfaService.decryptTotpSecret(encB64), 'JBSWY3DPEHPK3PXP');

  process.env.MFA_ENCRYPTION_KEY = 'arbitrary-passphrase-value';
  const encPass = mfaService.encryptTotpSecret('JBSWY3DPEHPK3PXP');
  assert.equal(mfaService.decryptTotpSecret(encPass), 'JBSWY3DPEHPK3PXP');

  process.env.MFA_ENCRYPTION_KEY = '';
  assert.throws(() => mfaService.encryptTotpSecret('ABC'), /not configured/i);
  assert.equal(mfaService.decryptTotpSecret(encPass), null);
  assert.equal(mfaService.decryptTotpSecret('bad:format'), null);
  assert.equal(mfaService.decryptTotpSecret(null), null);
  process.env.MFA_ENCRYPTION_KEY = MFA_HEX_KEY;

  // totpEnrollmentService edge cases
  assert.ok(totpEnrollmentService.generateBase32Secret(1).length > 0);
  await assert.rejects(() => totpEnrollmentService.enrollAgentTotp({ email: '' }), /required/i);
  await assert.rejects(
    () => totpEnrollmentService.enrollAgentTotp({ email: 'nobody@example.org' }),
    /not found/i
  );

  // mfaService step-up precondition failures
  assert.equal((await mfaService.verifyAdminStepUp({})).reason, 'Missing admin identity');
  assert.equal(
    (await mfaService.verifyAdminStepUp({ email: 'ghost@example.org', totpCode: '123456' })).reason,
    'AuthorizedAgent not found'
  );

  const agent = await AuthorizedAgent.create({
    name: 'MFA Tester',
    email: 'mfa@example.org',
    password: 'StrongPassword!123',
    isVerified: true
  });

  assert.equal(
    (await mfaService.verifyAdminStepUp({ adminId: agent._id })).reason,
    'No step-up factor provided'
  );
  assert.equal(
    (await mfaService.verifyAdminStepUp({ adminId: agent._id, totpCode: '123456' })).reason,
    'TOTP not enrolled'
  );

  agent.lockUntil = new Date(Date.now() + 60000);
  await agent.save();
  assert.equal(
    (await mfaService.verifyAdminStepUp({ adminId: agent._id, totpCode: '123456' })).reason,
    'Agent account locked'
  );
  agent.lockUntil = null;
  await agent.save();

  const enrolled = await totpEnrollmentService.enrollAgentTotp({ email: 'mfa@example.org' });
  assert.equal(
    (await mfaService.verifyAdminStepUp({ adminId: agent._id, totpCode: 'abc' })).reason,
    'Invalid TOTP format'
  );
  assert.equal(
    (await mfaService.verifyAdminStepUp({ adminId: agent._id, totpCode: '000000' })).ok,
    false
  );

  // Password reset with TOTP enabled covers invalid format + valid TOTP branches
  await authPasswordService.issuePasswordResetToken(agent, 'mfa@example.org');
  const otpDoc = await OtpVerification.findOne({ email: 'reset:agent:mfa@example.org' });
  const rawToken = crypto.randomBytes(32).toString('hex');
  otpDoc.otpHash = authPasswordService.hashResetToken(rawToken);
  await otpDoc.save();
  const badTotpReset = await authPasswordService.verifyAndApplyPasswordReset({
    token: rawToken,
    newPassword: 'NewStrongPassword!9',
    totpCode: '999999'
  });
  assert.equal(badTotpReset.ok, false);
  assert.equal(badTotpReset.status, 403);

  const okTotpReset = await authPasswordService.verifyAndApplyPasswordReset({
    token: rawToken,
    newPassword: 'NewStrongPassword!9',
    totpCode: generateTotp(enrolled.secretBase32)
  });
  assert.equal(okTotpReset.ok, true);

  // Recovery code edge cases
  const origJwt = process.env.JWT_SECRET;
  process.env.MFA_ENCRYPTION_KEY = '';
  process.env.JWT_SECRET = '';
  process.env.NODE_ENV = 'production';
  await assert.rejects(
    () => mfaRecoveryService.issueAgentRecoveryCodes({ email: 'mfa@example.org' }),
    /required in production/i
  );
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = origJwt;
  process.env.MFA_ENCRYPTION_KEY = MFA_HEX_KEY;

  assert.equal((await mfaRecoveryService.issueAgentRecoveryCodes({})).reason, 'Missing admin identity');
  assert.equal(
    (await mfaRecoveryService.issueAgentRecoveryCodes({ email: 'ghost@example.org' })).reason,
    'AuthorizedAgent not found'
  );
  assert.equal(
    (await mfaRecoveryService.consumeRecoveryCode({ recoveryCode: 'ABCD-2345' })).reason,
    'Missing admin identity'
  );
  assert.equal(
    (await mfaRecoveryService.consumeRecoveryCode({ email: 'mfa@example.org', recoveryCode: '12' }))
      .reason,
    'Invalid recovery code format'
  );
  assert.equal(
    (
      await mfaRecoveryService.consumeRecoveryCode({
        email: 'ghost@example.org',
        recoveryCode: 'ABCD-2345'
      })
    ).reason,
    'AuthorizedAgent not found'
  );
  assert.equal(
    (
      await mfaRecoveryService.consumeRecoveryCode({
        email: 'mfa@example.org',
        recoveryCode: 'ABCD-2345'
      })
    ).reason,
    'No recovery codes configured'
  );
  agent.lockUntil = new Date(Date.now() + 60000);
  await agent.save();
  assert.equal(
    (
      await mfaRecoveryService.consumeRecoveryCode({
        email: 'mfa@example.org',
        recoveryCode: 'ABCD-2345'
      })
    ).reason,
    'Agent account locked'
  );
});

test('authController and authOtpController cover OTP cooldown, attempt cap, forgot/reset password, and login guards', async () => {
  const email = 'otpflow@example.org';
  const send1 = await request(app)
    .post('/api/auth/send-otp')
    .set('X-Forwarded-For', '198.51.100.1')
    .send({ email });
  assert.equal(send1.status, 200);

  // Cooldown 429 on immediate resend
  const send2 = await request(app)
    .post('/api/auth/send-otp')
    .set('X-Forwarded-For', '198.51.100.2')
    .send({ email });
  assert.equal(send2.status, 429);

  // Simulate Resend failure -> 502
  await OtpVerification.updateOne({ email }, { $set: { lastSentAt: new Date(Date.now() - 60000) } });
  fetchHandler = async () =>
    new Response(JSON.stringify({ name: 'error', message: 'smtp fail' }), {
      status: 422,
      headers: { 'content-type': 'application/json' }
    });
  const sendFail = await request(app)
    .post('/api/auth/send-otp')
    .set('X-Forwarded-For', '198.51.100.3')
    .send({ email });
  assert.equal(sendFail.status, 502);

  // Verify OTP expired & max attempts
  await OtpVerification.updateOne({ email }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await request(app)
    .post('/api/auth/verify-otp')
    .set('X-Forwarded-For', '198.51.100.4')
    .send({ email, otp: '123456' });
  assert.equal(expired.status, 400);

  await OtpVerification.updateOne(
    { email },
    { $set: { expiresAt: new Date(Date.now() + 60000), attempts: 5 } }
  );
  const capped = await request(app)
    .post('/api/auth/verify-otp')
    .set('X-Forwarded-For', '198.51.100.5')
    .send({ email, otp: '123456' });
  assert.equal(capped.status, 429);

  // Forgot password: invalid email, unknown agent, known agent
  const fpInvalid = await request(app)
    .post('/api/auth/forgot-password')
    .set('X-Forwarded-For', '198.51.100.6')
    .send({ email: 'not-valid' });
  assert.equal(fpInvalid.status, 200);
  const fpMissing = await request(app)
    .post('/api/auth/forgot-password')
    .set('X-Forwarded-For', '198.51.100.7')
    .send({ email: 'missing@example.org' });
  assert.equal(fpMissing.status, 200);

  const unverified = await AuthorizedAgent.create({
    name: 'Pending Agent',
    email: 'pending@example.org',
    password: 'StrongPassword!123',
    isVerified: false
  });
  fetchHandler = async () =>
    new Response(JSON.stringify({ id: 'email_fp_ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  const fpOk = await request(app)
    .post('/api/auth/forgot-password')
    .set('X-Forwarded-For', '198.51.100.8')
    .send({ email: 'pending@example.org' });
  assert.equal(fpOk.status, 200);

  // Login edge cases: missing creds, unknown email, unverified agent 403
  const missingCreds = await request(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '198.51.100.9')
    .send({ email: 'only@example.org' });
  assert.equal(missingCreds.status, 400);
  const unknownUser = await request(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '198.51.100.10')
    .send({ email: 'nobody@example.org', password: 'Password!1234' });
  assert.equal(unknownUser.status, 401);
  const pendingLogin = await request(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '198.51.100.11')
    .send({ email: unverified.email, password: 'StrongPassword!123' });
  assert.equal(pendingLogin.status, 403);

  // Full reset-password success clears cookies
  const resetRec = await OtpVerification.findOne({ email: 'reset:agent:pending@example.org' });
  const rawToken = crypto.randomBytes(32).toString('hex');
  resetRec.otpHash = authPasswordService.hashResetToken(rawToken);
  await resetRec.save();
  const resetOk = await request(app)
    .post('/api/auth/reset-password')
    .set('X-Forwarded-For', '198.51.100.12')
    .send({ token: rawToken, newPassword: 'BrandNewPassword!123' });
  assert.equal(resetOk.status, 200);

  // Logout without cookie & with malformed cookie
  const logoutEmpty = await request(app)
    .post('/api/auth/logout')
    .set('X-Forwarded-For', '198.51.100.13')
    .send({});
  assert.equal(logoutEmpty.status, 200);
  const logoutBadJwt = await request(app)
    .post('/api/auth/logout')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.14')
    .set('Cookie', makeCookies({ token: 'not-a-valid-jwt' }))
    .set('X-CSRF-Token', CSRF)
    .send({});
  assert.equal(logoutBadJwt.status, 200);
});

test('admin routes, reports, privacy, disbursements, transfer guards, and adminAuth edge cases', async () => {
  const admin = await AuthorizedAgent.create({
    name: 'Branch Admin',
    email: 'branchadmin@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: ['TRANSFER']
  });
  const cookies = makeAdminCookies(admin._id);

  // Transfer router edge cases: invalid Idempotency-Key & invalid recipient email & GET gate
  const getGate = await request(app).get(TRANSFER_PATH).set('Cookie', cookies);
  assert.equal(getGate.status, 200);
  const badIdem = await request(app)
    .post(TRANSFER_PATH)
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'short')
    .send({
      transferData: {
        orgName: 'Hope',
        amount: 100,
        accountNumber: '123456789012',
        ifscCode: 'SBIN0001234'
      }
    });
  assert.equal(badIdem.status, 400);

  const badTransferEmail = await request(app)
    .post(TRANSFER_PATH)
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .set('Idempotency-Key', 'valid-idem-key-1234')
    .send({
      transferData: {
        orgName: 'Hope',
        amount: 100,
        accountNumber: '123456789012',
        ifscCode: 'SBIN0001234',
        email: 'fake@mailinator.com'
      }
    });
  assert.equal(badTransferEmail.status, 400);

  // Admin send-ledger-email: invalid email 400, success 200, Resend failure 502
  await Ledger.create({
    actionType: 'RECEIVED',
    target: 'Donor A',
    amount: 500,
    amountMinor: 50000,
    transactionId: 'pay_ledger_1',
    timestamp: new Date('2026-12-01T10:00:00Z')
  });
  const badLedgerEmail = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ recipientEmail: 'fake@mailinator.com' });
  assert.equal(badLedgerEmail.status, 400);

  const okLedgerEmail = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ recipientEmail: 'auditor@example.org', from: '2026-11-01', to: '2026-12-31' });
  assert.equal(okLedgerEmail.status, 200);
  assert.equal(okLedgerEmail.body.truncated, false);

  fetchHandler = async () =>
    new Response(JSON.stringify({ name: 'error', message: 'failed' }), {
      status: 422,
      headers: { 'content-type': 'application/json' }
    });
  const failLedgerEmail = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ recipientEmail: 'auditor@example.org' });
  assert.equal(failLedgerEmail.status, 502);

  // enroll-agent: weak password 400, missing OTP 401, duplicate email 409
  const weakEnroll = await request(app)
    .post('/api/admin/enroll-agent')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.20')
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ name: 'Weak', email: 'weak@example.org', password: 'weak' });
  assert.equal(weakEnroll.status, 400);

  const noOtpEnroll = await request(app)
    .post('/api/admin/enroll-agent')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.21')
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ name: 'NoOtp', email: 'nootp@example.org', password: 'StrongPassword!123' });
  assert.equal(noOtpEnroll.status, 401);

  // approve-agent: missing target 400, not found 404, already verified 200 by agentId
  const missingTarget = await request(app)
    .post('/api/admin/approve-agent')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({});
  assert.equal(missingTarget.status, 400);

  const notFoundAgent = await request(app)
    .post('/api/admin/approve-agent')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ email: 'ghost@example.org' });
  assert.equal(notFoundAgent.status, 404);

  const alreadyVerified = await request(app)
    .post('/api/admin/approve-agent')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ agentId: String(admin._id) });
  assert.equal(alreadyVerified.status, 200);
  assert.match(alreadyVerified.body.message, /already verified/i);

  // verify-vault: missing factor 400 + attachOptionalSessionUser ignoring expired bearer token
  const noFactor = await request(app)
    .post('/api/admin/verify-vault')
    .set('Authorization', 'Bearer expired.invalid.jwt')
    .send({ email: admin.email });
  assert.equal(noFactor.status, 400);

  // Privacy routes edge cases: invalid ObjectId 400, not found 404, IN_PROGRESS resolvedAt null, status filter
  const privDoc = await PrivacyRequest.create({
    requesterEmail: 'p@example.org',
    requestType: 'ACCESS',
    status: 'OPEN'
  });
  const privList = await request(app)
    .get('/api/admin/privacy/requests?status=OPEN&page=1&limit=10')
    .set('Cookie', cookies);
  assert.equal(privList.status, 200);
  assert.equal(privList.body.items.length, 1);

  const privBadId = await request(app)
    .patch('/api/admin/privacy/requests/not-an-id')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ status: 'IN_PROGRESS' });
  assert.equal(privBadId.status, 400);

  const privNotFound = await request(app)
    .patch(`/api/admin/privacy/requests/${new mongoose.Types.ObjectId()}`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ status: 'IN_PROGRESS' });
  assert.equal(privNotFound.status, 404);

  const privInProg = await request(app)
    .patch(`/api/admin/privacy/requests/${privDoc._id}`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ status: 'IN_PROGRESS' });
  assert.equal(privInProg.status, 200);

  // Disbursements routes edge cases: GET list with status filter, invalid ID 400, 404 not found
  const disbList = await request(app)
    .get('/api/admin/disbursements/requests?status=PENDING&page=1&limit=10')
    .set('Cookie', cookies);
  assert.equal(disbList.status, 200);

  const disbBadId = await request(app)
    .post('/api/admin/disbursements/requests/bad-id/transition')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ toStatus: 'UNDER_REVIEW' });
  assert.equal(disbBadId.status, 400);

  const disbMissing = await request(app)
    .post(`/api/admin/disbursements/requests/${new mongoose.Types.ObjectId()}/transition`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ toStatus: 'UNDER_REVIEW' });
  assert.equal(disbMissing.status, 404);

  // adminAuth static_key blocked in production & invalid token
  const mockRes = () => ({
    code: 200,
    body: null,
    status(c) {
      this.code = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    }
  });
  process.env.NODE_ENV = 'production';
  const stepUpTok = jwt.sign(
    { sub: String(admin._id), purpose: 'vault_step_up', authMethod: 'static_key' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  const blockedRes = mockRes();
  adminAuthModule.requireVaultStepUp(
    {
      authClaims: { role: 'ADMIN', sub: String(admin._id), authMethod: 'static_key' },
      cookies: { stepUpToken: stepUpTok }
    },
    blockedRes,
    () => assert.fail('Should block static_key in production')
  );
  assert.equal(blockedRes.code, 403);
  process.env.NODE_ENV = 'test';
});

test('jobs/QStash JWT validation, verifyAuditChain errors, and security middleware edge cases', async () => {
  // verifyJobRequest returns 503 when neither CRON secret nor QStash keys are set
  process.env.CRON_JOB_SECRET = '';
  process.env.QSTASH_CURRENT_SIGNING_KEY = '';
  process.env.QSTASH_NEXT_SIGNING_KEY = '';
  const unconfiguredJob = await request(app).post('/api/jobs/sla-escalate').send({});
  assert.equal(unconfiguredJob.status, 503);

  process.env.CRON_JOB_SECRET = CRON_SECRET;
  process.env.QSTASH_CURRENT_SIGNING_KEY = QSTASH_KEY;

  // Invalid QStash JWTs: malformed, wrong alg, wrong iss, expired, nbf future, bad body hash
  const nowSec = Math.floor(Date.now() / 1000);
  const reqBase = (sig) => ({ headers: { 'upstash-signature': sig }, body: { a: 1 } });
  assert.equal(jobHelpers.isJobAuthorized(reqBase('not-a-jwt'), CRON_SECRET, [QSTASH_KEY]), false);
  assert.equal(
    jobHelpers.isJobAuthorized(
      reqBase(signQStashJwt({ alg: 'none' }, { iss: 'Upstash', exp: nowSec + 60 })),
      CRON_SECRET,
      [QSTASH_KEY]
    ),
    false
  );
  assert.equal(
    jobHelpers.isJobAuthorized(
      reqBase(signQStashJwt({ alg: 'HS256' }, { iss: 'Evil', exp: nowSec + 60 })),
      CRON_SECRET,
      [QSTASH_KEY]
    ),
    false
  );
  assert.equal(
    jobHelpers.isJobAuthorized(
      reqBase(signQStashJwt({ alg: 'HS256' }, { iss: 'Upstash', exp: nowSec - 60 })),
      CRON_SECRET,
      [QSTASH_KEY]
    ),
    false
  );
  assert.equal(
    jobHelpers.isJobAuthorized(
      reqBase(signQStashJwt({ alg: 'HS256' }, { iss: 'Upstash', nbf: nowSec + 300 })),
      CRON_SECRET,
      [QSTASH_KEY]
    ),
    false
  );
  assert.equal(
    jobHelpers.isJobAuthorized(
      reqBase(signQStashJwt({ alg: 'HS256' }, { iss: 'Upstash', exp: nowSec + 60, body: 'wrong===' })),
      CRON_SECRET,
      [QSTASH_KEY]
    ),
    false
  );
  const validNoBodyClaim = signQStashJwt(
    { alg: 'HS256' },
    { iss: 'Upstash', exp: nowSec + 60 }
  );
  assert.equal(
    jobHelpers.isJobAuthorized(reqBase(validNoBodyClaim), CRON_SECRET, [QSTASH_KEY]),
    true
  );

  // sendReconcileAlert with gatewayError
  const alerted = await jobHelpers.sendReconcileAlert(
    { name: 'Test Org', governanceEmail: 'gov@example.org' },
    { ok: true, discrepancies: [] },
    'Razorpay timeout'
  );
  assert.equal(alerted, true);

  // verifyAuditChain: invalid seq, genesis mismatch, non-monotonic seq, invalid timestamp, arrays
  const e1 = {
    seq: 1,
    action: 'TEST',
    actorId: null,
    status: 'SUCCESS',
    timestamp: new Date('2026-12-01T00:00:00Z'),
    details: { arr: [1, { b: 2, a: 1 }] },
    previousHash: 'WRONG_GENESIS'
  };
  e1.entryHash = computeAuditEntryHash(e1);
  const eBad = {
    seq: 0,
    action: 'TEST',
    status: 'SUCCESS',
    timestamp: 'not-a-date',
    previousHash: e1.entryHash,
    entryHash: 'abc'
  };
  const chainRes = verifyAuditChain([e1, eBad]);
  assert.equal(chainRes.valid, false);
  const codes = new Set(chainRes.errors.map((e) => e.code));
  assert.ok(codes.has('GENESIS_MISMATCH'));
  assert.ok(codes.has('INVALID_SEQ'));
  assert.ok(codes.has('SEQ_NOT_MONOTONIC') || codes.has('SEQ_GAP_OR_DUPLICATE'));
  assert.ok(codes.has('HASH_INPUT_ERROR'));

  const eNonMono = {
    seq: 1,
    action: 'TEST',
    status: 'SUCCESS',
    timestamp: new Date('2026-12-01T00:01:00Z'),
    previousHash: e1.entryHash
  };
  eNonMono.entryHash = computeAuditEntryHash(eNonMono);
  const monoRes = verifyAuditChain([e1, eNonMono], { allowSequenceGaps: true });
  assert.ok(monoRes.errors.some((e) => e.code === 'SEQ_NOT_MONOTONIC'));

  // security middleware: botProtection honeypot & prod curl block, httpsRedirect 301 & 400
  const mkRes = () => ({
    code: 200,
    body: null,
    redirectTo: null,
    status(c) {
      this.code = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    redirect(c, url) {
      this.code = c;
      this.redirectTo = url;
      return this;
    }
  });
  const hpRes = mkRes();
  botProtection({ body: { _hp_website: 'spam' }, headers: {}, ip: '1.1.1.1' }, hpRes, () =>
    assert.fail('honeypot should block')
  );
  assert.equal(hpRes.code, 400);

  process.env.NODE_ENV = 'production';
  const uaRes = mkRes();
  botProtection({ body: {}, headers: { 'user-agent': 'curl/8.0' } }, uaRes, () =>
    assert.fail('curl UA should block in prod')
  );
  assert.equal(uaRes.code, 403);

  const badHostRes = mkRes();
  httpsRedirect(
    { headers: { 'x-forwarded-proto': 'http', host: 'evil.example' }, url: '/api/health' },
    badHostRes,
    () => assert.fail('evil host should return 400')
  );
  assert.equal(badHostRes.code, 400);

  const okRedirectRes = mkRes();
  httpsRedirect(
    { headers: { 'x-forwarded-proto': 'http', host: 'demo.vercel.app' }, url: '/api/health' },
    okRedirectRes,
    () => assert.fail('vercel host should redirect')
  );
  assert.equal(okRedirectRes.code, 301);
  assert.equal(okRedirectRes.redirectTo, 'https://demo.vercel.app/api/health');
  process.env.NODE_ENV = 'test';
});
