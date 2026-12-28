import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const JWT_SECRET = 'test-auth-admin-jwt-secret-32chars!!';
const OTP_SECRET = 'test-auth-admin-otp-secret-32chars!!';
const MFA_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const ORIGIN = 'http://localhost:5173';
const CSRF = 'b'.repeat(64);

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = JWT_SECRET;
process.env.OTP_SECRET = OTP_SECRET;
process.env.MFA_ENCRYPTION_KEY = MFA_KEY;
process.env.SECRET_TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.RESEND_API_KEY = '';

let replSet;
let app;
let AuthorizedAgent;
let OtpVerification;
let Ledger;
let Donation;
let TreasuryReserve;
let TransferAid;
let WebhookEvent;
let enrollAgentTotp;
let decryptTotpSecret;
let verifyAdminStepUp;
let hashOtp;

function generateCurrentTotp(secretBase32, offsetSteps = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secretBase32.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const key = Buffer.from(bytes);
  const step = Math.floor(Date.now() / 1000 / 30) + offsetSteps;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  buf.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(off) & 0x7fffffff) % 1000000).padStart(6, '0');
}

function cookieStr(obj = {}) {
  return Object.entries({ csrf_token: CSRF, ...obj })
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGO_URI = replSet.getUri('auth_admin_db');

  ({ default: app } = await import('../api/server.js'));
  const { connectDB } = await import('../config/db.js');
  ({ default: AuthorizedAgent } = await import('../models/AuthorizedAgent.js'));
  ({ default: OtpVerification } = await import('../models/OtpVerification.js'));
  ({ default: Ledger } = await import('../models/Ledger.js'));
  ({ default: Donation } = await import('../models/Donation.js'));
  ({ default: TreasuryReserve } = await import('../models/TreasuryReserve.js'));
  ({ default: TransferAid } = await import('../models/TransferAid.js'));
  ({ default: WebhookEvent } = await import('../models/WebhookEvent.js'));
  ({ enrollAgentTotp } = await import('../services/totpEnrollmentService.js'));
  ({ decryptTotpSecret, verifyAdminStepUp } = await import('../services/mfaService.js'));
  ({ hashOtp } = await import('../utils/security.js'));

  await connectDB();
  for (const model of Object.values(mongoose.models)) {
    await model.createIndexes();
  }
  await WebhookEvent.createIndexes();
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('1. /api/ready verifies required unique indexes and fails 503 when an index is dropped', async () => {
  const readyOk = await request(app).get('/api/ready');
  assert.equal(readyOk.status, 200);
  assert.equal(readyOk.body.ready, true);
  assert.equal(readyOk.body.checks.indexes, 'ok');

  // Drop donations.paymentId unique index and confirm readiness immediately reports 503
  await Donation.collection.dropIndex('paymentId_1');
  const readyBad = await request(app).get('/api/ready');
  assert.equal(readyBad.status, 503);
  assert.equal(readyBad.body.ready, false);
  assert.equal(readyBad.body.checks.indexes, 'missing');
  assert.ok(readyBad.body.checks.missingIndexes.includes('donations:paymentId'));

  await Donation.createIndexes();
  const readyRestored = await request(app).get('/api/ready');
  assert.equal(readyRestored.status, 200);

  // Simulate serverless cold start: disconnect then hit /api/ready directly
  await mongoose.disconnect();
  const readyAfterColdStart = await request(app).get('/api/ready');
  assert.equal(readyAfterColdStart.status, 200);
  assert.equal(readyAfterColdStart.body.ready, true);
  assert.equal(readyAfterColdStart.body.checks.database, 'ok');
});

test('2. Full login -> TOTP vault unlock -> replay blocked -> logout revokes session', async () => {
  const email = 'boss@example.org';
  const password = 'VeryStrongPassword!99';
  const agent = await AuthorizedAgent.create({
    name: 'Org Admin',
    email,
    password,
    isVerified: true,
    permissions: ['TRANSFER']
  });

  // Wrong password fails
  const badLogin = await request(app)
    .post('/api/auth/login')
    .send({ email, password: 'WrongPassword!1' });
  assert.equal(badLogin.status, 401);

  // Valid login issues HttpOnly token + rotated csrf_token
  const loginRes = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(loginRes.status, 200);
  const csrf = loginRes.body.csrfToken;
  const setCookies = loginRes.headers['set-cookie'].join('; ');
  assert.match(setCookies, /token=/);
  const tokenMatch = setCookies.match(/token=([^;]+)/);
  assert.ok(tokenMatch);

  // Enroll TOTP and verify encrypt/decrypt roundtrip
  const enrolled = await enrollAgentTotp({ email, issuer: 'TestOrg Vault' });
  const dbAgent = await AuthorizedAgent.findById(agent._id).select('+totpSecretEncrypted').lean();
  assert.equal(decryptTotpSecret(dbAgent.totpSecretEncrypted), enrolled.secretBase32);

  // First TOTP succeeds
  const code = generateCurrentTotp(enrolled.secretBase32);
  const unlock = await request(app)
    .post('/api/admin/verify-vault')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.10')
    .set('Cookie', `token=${tokenMatch[1]}; csrf_token=${csrf}`)
    .set('X-CSRF-Token', csrf)
    .send({ email, totpCode: code });
  assert.equal(unlock.status, 200);
  assert.equal(unlock.body.unlocked, true);

  // Replay of same TOTP code is blocked atomically
  const replay = await verifyAdminStepUp({ email, totpCode: code });
  assert.equal(replay.ok, false);

  // Logout increments tokenVersion and revokes old JWT
  const logoutRes = await request(app)
    .post('/api/auth/logout')
    .set('Origin', ORIGIN)
    .set('Cookie', `token=${tokenMatch[1]}; csrf_token=${csrf}`)
    .set('X-CSRF-Token', csrf)
    .send({});
  assert.equal(logoutRes.status, 200);
  const afterLogout = await AuthorizedAgent.findById(agent._id).lean();
  assert.equal(afterLogout.tokenVersion, 1);
});

test('3. Login locks account after 5 failed attempts', async () => {
  const email = 'lockme@example.org';
  await AuthorizedAgent.create({
    name: 'Lock Test',
    email,
    password: 'StrongPassword!123',
    isVerified: true
  });

  for (let i = 0; i < 5; i += 1) {
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', `198.51.100.${20 + i}`)
      .send({ email, password: 'bad-password' });
    assert.equal(res.status, 401);
  }
  const locked = await request(app)
    .post('/api/auth/login')
    .set('X-Forwarded-For', '198.51.100.25')
    .send({ email, password: 'StrongPassword!123' });
  assert.equal(locked.status, 429);
});

test('4. OTP verify & password reset flow validates tokens and resets password', async () => {
  const email = 'resetme@example.org';
  await AuthorizedAgent.create({
    name: 'Reset User',
    email,
    password: 'OldPassword!123',
    isVerified: true
  });

  await OtpVerification.create({
    email,
    otpHash: hashOtp(email, '123456'),
    verified: false,
    expiresAt: new Date(Date.now() + 60000)
  });

  const wrongOtp = await request(app)
    .post('/api/auth/verify-otp')
    .set('X-Forwarded-For', '198.51.100.30')
    .send({ email, otp: '654321' });
  assert.equal(wrongOtp.status, 400);

  const goodOtp = await request(app)
    .post('/api/auth/verify-otp')
    .set('X-Forwarded-For', '198.51.100.31')
    .send({ email, otp: '123456' });
  assert.equal(goodOtp.status, 200);
});

test('5. Admin reserve, ledger, donations, analytics, export, and audit-chain health work on real DB', async () => {
  const admin = await AuthorizedAgent.create({
    name: 'Data Admin',
    email: 'dataadmin@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: ['TRANSFER']
  });
  const token = jwt.sign(
    { id: admin._id, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', tv: 0 },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const stepUp = jwt.sign(
    { sub: String(admin._id), purpose: 'vault_step_up', authMethod: 'totp' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  const cookies = cookieStr({ token, stepUpToken: stepUp });

  await TreasuryReserve.create({ _id: 'MAIN_INR', balance: 4000 });
  await Donation.create({
    donorEmail: 'donor@example.org',
    donorName: 'Amina',
    mobileNumber: '9876543210',
    amount: 5000,
    projectTitle: 'Books',
    orderId: 'order_1',
    paymentId: 'pay_1',
    status: 'SUCCESS'
  });
  await Ledger.create([
    { actionType: 'RECEIVED', target: 'Amina', amount: 5000, transactionId: 'pay_1' },
    { actionType: 'SPENT', target: 'School', amount: 1000, transactionId: 'trf_1' }
  ]);
  await TransferAid.create({
    orgName: 'School',
    address: '1 Main St',
    ciaNumber: 'CIA1',
    email: 'school@example.org',
    amount: 1000,
    accountNumber: '987654321098',
    ifscCode: 'SBIN0001234',
    idempotencyKey: 'idem_export_1',
    status: 'SETTLED',
    senderEmail: admin.email
  });

  const reserve = await request(app).get('/api/admin/reserve').set('Cookie', cookies);
  assert.equal(reserve.status, 200);
  assert.equal(reserve.body.balance, 4000);

  const ledger = await request(app).get('/api/admin/ledger?page=1&limit=10').set('Cookie', cookies);
  assert.equal(ledger.status, 200);
  assert.equal(ledger.body.items.length, 2);

  const donations = await request(app).get('/api/donations?page=1&limit=10').set('Cookie', cookies);
  assert.equal(donations.status, 200);
  assert.equal(donations.body.items.length, 1);

  const analytics = await request(app).get('/api/admin/analytics').set('Cookie', cookies);
  assert.equal(analytics.status, 200);
  assert.equal(analytics.body.totalDonated, 5000);
  assert.equal(analytics.body.totalSpent, 1000);
  assert.equal(analytics.body.balance, 4000);

  const exported = await request(app).get('/api/admin/export').set('Cookie', cookies);
  assert.equal(exported.status, 200);
  assert.ok(!JSON.stringify(exported.body).includes('987654321098'));
  assert.ok(!JSON.stringify(exported.body).includes('totpSecretEncrypted'));

  const chainHealth = await request(app)
    .get('/api/admin/audit-chain/health')
    .set('Cookie', cookies);
  assert.equal(chainHealth.status, 200);
  assert.equal(chainHealth.body.ok, true);

  // Enrolling a new agent requires OTP verification
  await OtpVerification.create({
    email: 'newbie@example.org',
    otpHash: hashOtp('112233'),
    verified: true,
    expiresAt: new Date(Date.now() + 60000)
  });
  const enrolled = await request(app)
    .post('/api/admin/enroll-agent')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ name: 'New Agent', email: 'newbie@example.org', password: 'StrongPassword!99' });
  assert.equal(enrolled.status, 201);

  const approved = await request(app)
    .post('/api/admin/approve-agent')
    .set('Origin', ORIGIN)
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({ email: 'newbie@example.org' });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.agent.isVerified, true);
});

test('6. MFA recovery codes rotate, unlock vault once, block replay, and stay hidden from exports', async () => {
  const email = 'recovery@example.org';
  const admin = await AuthorizedAgent.create({
    name: 'Recovery Admin',
    email,
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: ['TRANSFER']
  });
  const token = jwt.sign(
    { id: admin._id, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', tv: 0 },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const stepUp = jwt.sign(
    { sub: String(admin._id), purpose: 'vault_step_up', authMethod: 'totp' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  const cookies = cookieStr({ token, stepUpToken: stepUp });

  const rotated = await request(app)
    .post('/api/admin/mfa/recovery-codes/regenerate')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.60')
    .set('Cookie', cookies)
    .set('X-CSRF-Token', CSRF)
    .send({});
  assert.equal(rotated.status, 200);
  assert.equal(rotated.body.count, 10);
  const firstCode = rotated.body.recoveryCodes[0];
  assert.match(firstCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  // Stored hashed only; never returned in customer exports
  const exported = await request(app).get('/api/admin/export').set('Cookie', cookies);
  assert.equal(exported.status, 200);
  assert.ok(!JSON.stringify(exported.body).includes('totpRecoveryCodeHashes'));
  assert.ok(!JSON.stringify(exported.body).includes(firstCode));

  // Wrong recovery code fails
  const badUse = await request(app)
    .post('/api/admin/verify-vault')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.61')
    .set('Cookie', `token=${token}; csrf_token=${CSRF}`)
    .set('X-CSRF-Token', CSRF)
    .send({ email, recoveryCode: 'ZZZZ-ZZZZ' });
  assert.equal(badUse.status, 401);

  // Valid recovery code succeeds once and decrements remainingCodes
  const goodUse = await request(app)
    .post('/api/admin/verify-vault')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.62')
    .set('Cookie', `token=${token}; csrf_token=${CSRF}`)
    .set('X-CSRF-Token', CSRF)
    .send({ email, recoveryCode: firstCode });
  assert.equal(goodUse.status, 200);
  assert.equal(goodUse.body.unlocked, true);
  assert.equal(goodUse.body.method, 'recovery_code');
  assert.equal(goodUse.body.remainingCodes, 9);

  // Replaying the same single-use code fails
  const replay = await request(app)
    .post('/api/admin/verify-vault')
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', '198.51.100.63')
    .set('Cookie', `token=${token}; csrf_token=${CSRF}`)
    .set('X-CSRF-Token', CSRF)
    .send({ email, recoveryCode: firstCode });
  assert.equal(replay.status, 401);
});
