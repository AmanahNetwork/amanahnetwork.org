import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aidRequestSchema,
  aidTransitionSchema,
  contactSchema,
  createOrderSchema,
  envSchema,
  validateWithZod
} from '../config/schemas.js';

test('1. Zod envSchema applies safe defaults and rejects bad NODE_ENV/URL', () => {
  const ok = validateWithZod(envSchema, {
    NODE_ENV: 'production',
    CLIENT_URL: 'https://example.org'
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.MONGO_MAX_POOL_SIZE, 5);
  assert.equal(ok.data.ORG_CURRENCY, 'INR');

  const bad = validateWithZod(envSchema, { CLIENT_URL: 'not-a-url', PORT: -1 });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.length >= 2);
});

test('2. Zod createOrderSchema validates money bounds and email', () => {
  assert.equal(
    validateWithZod(createOrderSchema, {
      amount: 500,
      donorEmail: 'donor@example.org',
      donorName: 'Amina',
      mobileNumber: '9876543210'
    }).ok,
    true
  );
  assert.equal(
    validateWithZod(createOrderSchema, {
      amount: 0,
      donorEmail: 'bad-email',
      donorName: '',
      mobileNumber: '12'
    }).ok,
    false
  );
});

test('3. Zod aidRequestSchema, aidTransitionSchema, and contactSchema enforce limits', () => {
  assert.equal(
    validateWithZod(aidRequestSchema, {
      beneficiaryEmail: 'school@example.org',
      projectTitle: 'Library Books',
      amountRequested: 25000,
      justificationQuery: 'Books for 120 students.'
    }).ok,
    true
  );
  assert.equal(validateWithZod(aidTransitionSchema, { toStatus: 'UNKNOWN' }).ok, false);
  assert.equal(
    validateWithZod(aidTransitionSchema, { toStatus: 'APPROVED', note: 'Verified docs' }).ok,
    true
  );
  assert.equal(
    validateWithZod(contactSchema, { name: 'A'.repeat(26), email: 'a@b.org', message: 'Hi' }).ok,
    false
  );
});
