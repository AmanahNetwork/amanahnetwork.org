import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.JWT_SECRET = 'test_jwt_privacy_12345';

const { default: app } = await import('../api/server.js');

test('1. Responses include X-Request-Id header (generated or echoed if valid)', async () => {
  const auto = await request(app).get('/api/health');
  assert.ok(auto.headers['x-request-id'], 'X-Request-Id must be present');

  const custom = await request(app).get('/api/health').set('X-Request-Id', 'req-trace-12345');
  assert.equal(custom.headers['x-request-id'], 'req-trace-12345');
});

test('2. /api/ready returns 503 when MongoDB is disconnected', async () => {
  const res = await request(app).get('/api/ready');
  assert.equal(res.status, 503);
  assert.equal(res.body.ready, false);
  assert.equal(res.body.checks.database, 'not_connected');
});

test('3. Privacy rights request validates email and requestType, admin routes require auth', async () => {
  const badEmail = await request(app)
    .post('/api/privacy/request')
    .send({ email: 'fake@mailinator.com', requestType: 'ERASURE' });
  assert.equal(badEmail.status, 400);

  const badType = await request(app)
    .post('/api/privacy/request')
    .send({ email: 'donor@example.org', requestType: 'UNKNOWN' });
  assert.equal(badType.status, 400);

  const adminList = await request(app).get('/api/admin/privacy/requests');
  assert.equal(adminList.status, 401);

  const adminPatch = await request(app)
    .patch('/api/admin/privacy/requests/507f1f77bcf86cd799439011')
    .send({ status: 'COMPLETED' });
  assert.equal(adminPatch.status, 401);
});

test('4. CSRF origin guard blocks cookie-authenticated POST without allowed Origin and strips X-Powered-By', async () => {
  const missingOrigin = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Cookie', 'token=dummy-session-cookie')
    .send({});
  assert.equal(missingOrigin.status, 403);
  assert.match(String(missingOrigin.body?.error || ''), /CSRF/i);
  assert.equal(missingOrigin.headers['x-powered-by'], undefined);

  const evilOrigin = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', 'https://evil-attacker.example')
    .set('Cookie', 'token=dummy-session-cookie')
    .send({});
  assert.equal(evilOrigin.status, 403);
  assert.equal(evilOrigin.headers['x-powered-by'], undefined);
});

test('5. Double-submit CSRF endpoint issues cookie+header and enforces exact token match', async () => {
  const tokenRes = await request(app).get('/api/csrf-token');
  assert.equal(tokenRes.status, 200);
  const csrfToken = tokenRes.body?.csrfToken;
  assert.match(String(csrfToken || ''), /^[a-f0-9]{64}$/i);
  assert.equal(tokenRes.headers['x-csrf-token'], csrfToken);
  const setCookie = (tokenRes.headers['set-cookie'] || []).join(';');
  assert.match(setCookie, /csrf_token=/);

  const missingHeader = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', 'http://localhost:5173')
    .set('Cookie', `token=dummy-session-cookie; csrf_token=${csrfToken}`)
    .send({});
  assert.equal(missingHeader.status, 403);
  assert.match(String(missingHeader.body?.error || ''), /token mismatch/i);

  const wrongHeader = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', 'http://localhost:5173')
    .set('Cookie', `token=dummy-session-cookie; csrf_token=${csrfToken}`)
    .set('X-CSRF-Token', '0'.repeat(64))
    .send({});
  assert.equal(wrongHeader.status, 403);
  assert.match(String(wrongHeader.body?.error || ''), /token mismatch/i);

  const validCsrf = await request(app)
    .post('/api/admin/send-ledger-email')
    .set('Origin', 'http://localhost:5173')
    .set('Cookie', `token=dummy-session-cookie; csrf_token=${csrfToken}`)
    .set('X-CSRF-Token', csrfToken)
    .send({});
  // Passes CSRF check and reaches JWT verification (401 for dummy JWT)
  assert.equal(validCsrf.status, 401);
});
