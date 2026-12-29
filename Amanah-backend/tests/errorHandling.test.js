import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
process.env.OTP_SECRET = crypto.randomBytes(24).toString('hex');

const { default: app } = await import('../api/server.js');

test('malformed JSON returns generic 400 message in test and production mode', async () => {
  const origEnv = process.env.NODE_ENV;
  try {
    const testRes = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    assert.equal(testRes.status, 400);
    assert.deepEqual(testRes.body, { error: 'Invalid JSON payload.' });

    process.env.NODE_ENV = 'production';
    const prodRes = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    assert.equal(prodRes.status, 400);
    assert.deepEqual(prodRes.body, { error: 'Invalid JSON payload.' });
  } finally {
    process.env.NODE_ENV = origEnv;
  }
});

test('oversized JSON body returns clean 413 without parser internals', async () => {
  const huge = JSON.stringify({ data: 'x'.repeat(2 * 1024 * 1024) });
  const res = await request(app)
    .post('/api/auth/login')
    .set('Content-Type', 'application/json')
    .send(huge);
  assert.equal(res.status, 413);
  assert.deepEqual(res.body, { error: 'Request payload is too large.' });
});

test('unknown route returns clean 404 JSON without stack trace', async () => {
  const res = await request(app).get('/api/does-not-exist-check');
  assert.equal(res.status, 404);
  assert.equal(typeof res.body?.error, 'string');
  assert.ok(!String(res.body?.error || '').includes('node_modules'));
});
