import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import WebhookEvent from '../models/WebhookEvent.js';
import {
  processPayoutWebhookEvent,
  processRazorpayWebhookEvent
} from '../services/webhookService.js';

/** @type {MongoMemoryReplSet} */
let replSet;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('amanah_webhook_fastpath'));
  await WebhookEvent.syncIndexes();
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

test('duplicate razorpay webhook returns 200 without opening a MongoDB transaction', async () => {
  const eventId = `evt_fp_${crypto.randomBytes(4).toString('hex')}`;
  await WebhookEvent.create({ eventId, provider: 'razorpay', event: 'payment.captured' });

  const originalStartSession = mongoose.startSession;
  let sessionCalls = 0;
  mongoose.startSession = async (...args) => {
    sessionCalls += 1;
    return Reflect.apply(originalStartSession, mongoose, args);
  };
  try {
    const res = await processRazorpayWebhookEvent({
      eventId,
      event: { event: 'payment.captured', payload: {} }
    });
    assert.deepEqual(res, { status: 200, body: { received: true, duplicate: true } });
    assert.equal(sessionCalls, 0);
  } finally {
    mongoose.startSession = originalStartSession;
  }
});

test('duplicate payout webhook returns 200 without opening a MongoDB transaction', async () => {
  const eventId = `evt_pay_fp_${crypto.randomBytes(4).toString('hex')}`;
  await WebhookEvent.create({ eventId, provider: 'payout', event: 'payout.processed' });

  const originalStartSession = mongoose.startSession;
  let sessionCalls = 0;
  mongoose.startSession = async (...args) => {
    sessionCalls += 1;
    return Reflect.apply(originalStartSession, mongoose, args);
  };
  try {
    const res = await processPayoutWebhookEvent({
      req: {},
      eventId,
      event: 'payout.processed',
      lookup: { providerPayoutId: 'pout_none' },
      isSettled: true
    });
    assert.deepEqual(res, { status: 200, body: { ok: true, idempotent: true, duplicate: true } });
    assert.equal(sessionCalls, 0);
  } finally {
    mongoose.startSession = originalStartSession;
  }
});
