import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import request from 'supertest';
import { OPENAPI_SCHEMAS } from '../config/schemas.js';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = '';
process.env.RESEND_API_KEY = '';
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.SECRET_TRANSFER_PATH = '/api/admin/secure-aid-fund-transfer';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_contract';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const openApiPath = path.resolve(__dirname, '..', '..', 'docs', 'openapi.json');
const { default: app } = await import('../api/server.js');

test('OpenAPI 3.1 spec exists, covers all Zod schemas, and has zero dangling $refs', () => {
  assert.ok(fs.existsSync(openApiPath), 'docs/openapi.json must exist');
  const spec = JSON.parse(fs.readFileSync(openApiPath, 'utf8'));
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(Object.keys(spec.paths).length >= 20);

  for (const schemaName of Object.keys(OPENAPI_SCHEMAS)) {
    assert.ok(spec.components.schemas[schemaName], `Missing component schema: ${schemaName}`);
  }

  const raw = JSON.stringify(spec);
  const refs = [...raw.matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g)].map((m) => m[1]);
  for (const refName of refs) {
    assert.ok(spec.components.schemas[refName], `Dangling $ref: ${refName}`);
  }
});

test('Core endpoints match OpenAPI contract status codes on invalid payloads', async () => {
  const health = await request(app).get('/api/health');
  assert.equal(health.status, 200);
  assert.ok(health.body.status);

  const ready = await request(app).get('/api/ready');
  assert.ok([200, 503].includes(ready.status));

  const badContact = await request(app).post('/api/contact').send({ name: '' });
  assert.equal(badContact.status, 400);
  assert.ok(badContact.body.error);

  const badAid = await request(app)
    .post('/api/disbursements/request')
    .send({ beneficiaryEmail: 'bad' });
  assert.equal(badAid.status, 400);
  assert.ok(Array.isArray(badAid.body.issues));

  const badBank = await request(app)
    .post('/api/verify-bank')
    .send({ accountNumber: '123', ifsc: 'BAD' });
  assert.equal(badBank.status, 400);
  assert.ok(Array.isArray(badBank.body.issues));
});
