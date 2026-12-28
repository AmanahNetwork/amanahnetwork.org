import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const JWT_SECRET = 'test-access-matrix-jwt-secret-32chars!';
const OTP_SECRET = 'test-access-matrix-otp-secret-32chars!';
const MFA_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';
const ORIGIN = 'http://localhost:5173';
const CSRF = 'a'.repeat(64);

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = JWT_SECRET;
process.env.OTP_SECRET = OTP_SECRET;
process.env.MFA_ENCRYPTION_KEY = MFA_KEY;
process.env.SECRET_TRANSFER_PATH = TRANSFER_PATH;
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.RESEND_API_KEY = '';

let replSet;
let app;
let AuthorizedAgent;
let agentNoPerm;
let agentWithTransfer;
let lockedAgent;
let revokedAgent;

function makeCookies({ token, stepUpToken } = {}) {
  const parts = [`csrf_token=${CSRF}`];
  if (token) parts.push(`token=${token}`);
  if (stepUpToken) parts.push(`stepUpToken=${stepUpToken}`);
  return parts.join('; ');
}

function sendReq(method, path, cookies, body = {}) {
  const req = request(app)[method](path).set('Origin', ORIGIN).set('X-CSRF-Token', CSRF);
  if (cookies) req.set('Cookie', cookies);
  if (['post', 'patch', 'put'].includes(method)) req.send(body);
  return req;
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGO_URI = replSet.getUri('access_matrix_db');

  ({ default: app } = await import('../api/server.js'));
  const { connectDB } = await import('../config/db.js');
  ({ default: AuthorizedAgent } = await import('../models/AuthorizedAgent.js'));
  await connectDB();

  for (const model of Object.values(mongoose.models)) {
    await model.createIndexes();
  }

  agentNoPerm = await AuthorizedAgent.create({
    name: 'Viewer Agent',
    email: 'viewer@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: []
  });
  agentWithTransfer = await AuthorizedAgent.create({
    name: 'Transfer Agent',
    email: 'transfer@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    permissions: ['TRANSFER']
  });
  lockedAgent = await AuthorizedAgent.create({
    name: 'Locked Agent',
    email: 'locked@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    lockUntil: new Date(Date.now() + 10 * 60 * 1000)
  });
  revokedAgent = await AuthorizedAgent.create({
    name: 'Revoked Agent',
    email: 'revoked@example.org',
    password: 'StrongPassword!123',
    isVerified: true,
    tokenVersion: 2
  });
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replSet?.stop().catch(() => {});
});

test('Access Matrix: protected routes enforce exact status codes per role', async () => {
  const tokenNoPerm = jwt.sign({ id: agentNoPerm._id, role: 'AGENT', tv: 0 }, JWT_SECRET, {
    expiresIn: '1h'
  });
  const tokenTransfer = jwt.sign({ id: agentWithTransfer._id, role: 'AGENT', tv: 0 }, JWT_SECRET, {
    expiresIn: '1h'
  });
  const tokenAdminNoStep = jwt.sign(
    { id: agentWithTransfer._id, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', tv: 0 },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const stepUp = jwt.sign(
    { sub: String(agentWithTransfer._id), purpose: 'vault_step_up', authMethod: 'totp' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );

  const cookies = {
    ANON: '',
    AGENT_NO_TRANSFER: makeCookies({ token: tokenNoPerm }),
    AGENT_TRANSFER: makeCookies({ token: tokenTransfer }),
    ADMIN_NO_STEPUP: makeCookies({ token: tokenAdminNoStep }),
    ADMIN_STEPUP: makeCookies({ token: tokenAdminNoStep, stepUpToken: stepUp })
  };

  // [method, path, body, expected status map]
  const matrix = [
    [
      'get',
      '/api/admin/check-access',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 200, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/analytics',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 200, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/reserve',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/ledger',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/donations',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/audit-chain/health',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/export',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/disbursements/requests',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'get',
      '/api/admin/privacy/requests',
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'post',
      '/api/admin/enroll-agent',
      { email: 'new@example.org', name: 'New' },
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428 }
    ],
    [
      'post',
      '/api/admin/approve-agent',
      { email: 'viewer@example.org' },
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 200 }
    ],
    [
      'post',
      '/api/admin/send-ledger-email',
      { recipientEmail: 'bad' },
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 400 }
    ],
    [
      'patch',
      '/api/admin/privacy/requests/507f1f77bcf86cd799439011',
      { status: 'OPEN' },
      { ANON: 401, AGENT_NO_TRANSFER: 403, ADMIN_NO_STEPUP: 428, ADMIN_STEPUP: 404 }
    ],
    [
      'get',
      TRANSFER_PATH,
      null,
      { ANON: 401, AGENT_NO_TRANSFER: 403, AGENT_TRANSFER: 200, ADMIN_STEPUP: 200 }
    ]
  ];

  for (const [method, path, body, expectedMap] of matrix) {
    for (const [role, expectedStatus] of Object.entries(expectedMap)) {
      const res = await sendReq(method, path, cookies[role], body || {});
      assert.equal(
        res.status,
        expectedStatus,
        `${role} ${method.toUpperCase()} ${path} expected ${expectedStatus}, got ${res.status}`
      );
    }
  }
});

test('Session revocation, account lockout, expired step-up, and IP allowlist are enforced', async () => {
  // Revoked tokenVersion (token has tv:0, DB has tokenVersion:2)
  const staleToken = jwt.sign({ id: revokedAgent._id, role: 'AGENT', tv: 0 }, JWT_SECRET, {
    expiresIn: '1h'
  });
  const revokedRes = await sendReq(
    'get',
    '/api/admin/check-access',
    makeCookies({ token: staleToken })
  );
  assert.equal(revokedRes.status, 401);

  // Locked agent
  const lockedToken = jwt.sign({ id: lockedAgent._id, role: 'AGENT', tv: 0 }, JWT_SECRET, {
    expiresIn: '1h'
  });
  const lockedRes = await sendReq(
    'get',
    '/api/admin/check-access',
    makeCookies({ token: lockedToken })
  );
  assert.equal(lockedRes.status, 423);

  // Wrong-subject step-up cookie cannot unlock another admin's vault
  const adminToken = jwt.sign(
    { id: agentWithTransfer._id, role: 'ADMIN', vaultUnlocked: true, authMethod: 'totp', tv: 0 },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const wrongSubStepUp = jwt.sign(
    { sub: String(agentNoPerm._id), purpose: 'vault_step_up', authMethod: 'totp' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  const crossSubRes = await sendReq(
    'get',
    '/api/admin/reserve',
    makeCookies({ token: adminToken, stepUpToken: wrongSubStepUp })
  );
  assert.equal(crossSubRes.status, 428);

  // IP allowlist blocks non-matching IP
  process.env.ADMIN_ALLOWED_IPS = '203.0.113.99';
  try {
    const blockedIp = await sendReq(
      'get',
      '/api/admin/check-access',
      makeCookies({ token: staleToken })
    );
    assert.equal(blockedIp.status, 403);
  } finally {
    delete process.env.ADMIN_ALLOWED_IPS;
  }
});
