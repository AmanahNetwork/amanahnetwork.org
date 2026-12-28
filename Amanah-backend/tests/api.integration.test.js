import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';

// Ensure test mode and clean env before importing app
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.RESEND_API_KEY = '';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.SECRET_TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_integration';
process.env.RAZORPAY_KEY_ID = 'rzp_test_integration';
process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_integration';
process.env.ORG_NAME = 'Example Charity';
process.env.ALLOWED_ORIGIN_DOMAINS = 'example-charity.org';
process.env.CONTACT_RECEIVER_EMAIL = 'inbox@example-charity.org';

const { default: app } = await import('../api/server.js');
const { maskAccountNumber } = await import('../utils/security.js');

test('1. GET /api/health returns operational status payload', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.ok(['healthy', 'degraded'].includes(res.body.status));
  assert.ok(typeof res.body.uptime === 'number');
  assert.ok(res.body.timestamp);
});

test('2. CORS rejects disallowed origins and allows configured origins', async () => {
  const blocked = await request(app)
    .get('/api/health')
    .set('Origin', 'https://example-charity.evil.com');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, 'Not allowed by CORS');

  const allowed = await request(app)
    .get('/api/health')
    .set('Origin', 'https://example-charity.org');
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://example-charity.org');
});

test('2b. CSP header omits unsafe-inline from script-src', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  const csp = String(res.headers['content-security-policy'] || '');
  assert.ok(csp.includes("script-src 'self' https://checkout.razorpay.com"), `Unexpected CSP: ${csp}`);
  assert.equal(csp.includes("'unsafe-inline'"), false, 'CSP must not include unsafe-inline');
});

test('3. Unauthenticated access to admin and transfer endpoints is rejected with 401', async () => {
  const endpoints = [
    { method: 'get', path: '/api/admin/ledger' },
    { method: 'get', path: '/api/admin/analytics' },
    { method: 'post', path: '/api/admin/secure-aid-fund-transfer' }
  ];

  for (const ep of endpoints) {
    const res = await request(app)[ep.method](ep.path).send({});
    assert.equal(res.status, 401, `${ep.method.toUpperCase()} ${ep.path} should return 401`);
  }

  const aidReqList = await request(app).get('/api/admin/disbursements/requests');
  assert.equal(aidReqList.status, 401);

  const exportRes = await request(app).get('/api/admin/export');
  assert.equal(exportRes.status, 401);
});

test('3c. POST /api/disbursements/request validates inputs cleanly', async () => {
  const badEmail = await request(app)
    .post('/api/disbursements/request')
    .send({
      beneficiaryEmail: 'fake@mailinator.com',
      projectTitle: 'Books',
      amountRequested: 500,
      justificationQuery: 'Need books'
    });
  assert.equal(badEmail.status, 400);

  const badAmount = await request(app)
    .post('/api/disbursements/request')
    .send({
      beneficiaryEmail: 'school@example.org',
      projectTitle: 'Books',
      amountRequested: 0,
      justificationQuery: 'Need books'
    });
  assert.equal(badAmount.status, 400);
});

test('3b. Removed unused routes (delete-data, digilocker, register, verify, create-member) return 404', async () => {
  const del = await request(app).post('/api/user/delete-data').send({});
  assert.equal(del.status, 404);
  const dl = await request(app).get('/api/auth/digilocker');
  assert.equal(dl.status, 404);
  const dlCb = await request(app).get('/api/auth/digilocker/callback');
  assert.equal(dlCb.status, 404);
  const reg = await request(app).post('/api/register').send({});
  assert.equal(reg.status, 404);
  const verify = await request(app).get(`/api/verify/${'a'.repeat(64)}`);
  assert.equal(verify.status, 404);
  const createMember = await request(app).post('/api/admin/create-member').send({});
  assert.equal(createMember.status, 404);
});

test('4. POST /api/contact validates inputs and does not mask delivery errors as 200', async () => {
  const badEmail = await request(app)
    .post('/api/contact')
    .send({ name: 'Test User', email: 'test@mailinator.com', message: 'Hello' });
  assert.equal(badEmail.status, 400);

  // With RESEND_API_KEY unset in test, should cleanly escape fields and return 502 (not ReferenceError or 200)
  const validPayload = await request(app)
    .post('/api/contact')
    .send({
      name: 'Amina Khan',
      email: 'amina@example.com',
      mobile: '+91 9876543210',
      message: 'Want to volunteer for relief work.'
    });
  assert.equal(validPayload.status, 502);
  assert.match(validPayload.body.error, /Unable to deliver contact application/);
});

test('5. POST /api/payment/verify rejects forged signatures and validates inputs', async () => {
  const missingRes = await request(app)
    .post('/api/payment/verify')
    .send({ razorpay_order_id: 'order_123' });
  assert.equal(missingRes.status, 400);

  const forgedRes = await request(app)
    .post('/api/payment/verify')
    .send({
      razorpay_order_id: 'order_123',
      razorpay_payment_id: 'pay_123',
      razorpay_signature: 'forged_signature_hex',
      amount: 500
    });
  assert.equal(forgedRes.status, 400);
  assert.equal(forgedRes.body.error, 'Invalid payment signature.');

  // Valid HMAC signature format check against gateway reconciliation (fails when gateway unreachable/mocked)
  const validSig = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update('order_123|pay_123')
    .digest('hex');

  const unverifiedGatewayRes = await request(app)
    .post('/api/payment/verify')
    .send({
      razorpay_order_id: 'order_123',
      razorpay_payment_id: 'pay_123',
      razorpay_signature: validSig,
      amount: 500
    });
  assert.ok([400, 500, 503].includes(unverifiedGatewayRes.status));
});

test('6. OTP endpoints reject invalid/disposable emails and missing payloads', async () => {
  const badOtpEmail = await request(app)
    .post('/api/auth/send-otp')
    .send({ email: 'spam@yopmail.com' });
  assert.equal(badOtpEmail.status, 400);

  const missingVerify = await request(app)
    .post('/api/auth/verify-otp')
    .send({ email: 'user@example.com' });
  assert.equal(missingVerify.status, 400);
});

test('7. Strengthened maskAccountNumber hides leading digits', () => {
  assert.equal(maskAccountNumber('123456789012'), '****9012');
  assert.equal(maskAccountNumber('1234'), '****');
});

test('8. Static admin key headers are completely removed and rejected with 401', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevAllow = process.env.ALLOW_STATIC_ADMIN_KEY;
  const prevKey = process.env.ADMIN_KEY;

  process.env.NODE_ENV = 'production';
  process.env.ALLOW_STATIC_ADMIN_KEY = 'true';
  process.env.ADMIN_KEY = 'test-static-key-should-never-work';

  try {
    const headerRes = await request(app)
      .get('/api/admin/check-access')
      .set('x-governance-key', process.env.ADMIN_KEY);
    assert.equal(headerRes.status, 401);

    const vaultRes = await request(app)
      .post('/api/admin/verify-vault')
      .send({ key: process.env.ADMIN_KEY });
    assert.equal(vaultRes.status, 400);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevAllow === undefined) delete process.env.ALLOW_STATIC_ADMIN_KEY;
    else process.env.ALLOW_STATIC_ADMIN_KEY = prevAllow;
    if (prevKey === undefined) delete process.env.ADMIN_KEY;
    else process.env.ADMIN_KEY = prevKey;
  }
});

test('9. hashOtp uses getOtpSecret and throws in production when both OTP_SECRET and JWT_SECRET are unset', async () => {
  const { hashOtp } = await import('../utils/security.js');
  const prevEnv = process.env.NODE_ENV;
  const prevOtp = process.env.OTP_SECRET;
  const prevJwt = process.env.JWT_SECRET;

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.OTP_SECRET;
    delete process.env.JWT_SECRET;
    assert.throws(() => hashOtp('user@example.com', '123456'), /OTP_SECRET or JWT_SECRET/);

    process.env.JWT_SECRET = 'prod-jwt-secret-key';
    const digest = hashOtp('user@example.com', '123456');
    assert.equal(digest.length, 64);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevOtp === undefined) delete process.env.OTP_SECRET;
    else process.env.OTP_SECRET = prevOtp;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
  }
});
