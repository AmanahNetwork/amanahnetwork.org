import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptField,
  encryptField,
  extractLast4,
  isEncryptedField
} from '../utils/fieldEncryption.js';

test('fieldEncryption encrypts, is idempotent, and roundtrips cleanly', () => {
  const plain = '123456789012';
  const encrypted = encryptField(plain);
  assert.ok(isEncryptedField(encrypted));
  assert.ok(!encrypted.includes(plain));
  assert.equal(encryptField(encrypted), encrypted, 'must not double-encrypt');
  assert.equal(decryptField(encrypted), plain);
  assert.equal(extractLast4(plain), '9012');
});

test('fieldEncryption leaves legacy plaintext readable and rejects malformed enc payloads', () => {
  assert.equal(decryptField('9988776655'), '9988776655');
  assert.throws(() => decryptField('enc:v1:bad'), /Malformed encrypted field/);
});
