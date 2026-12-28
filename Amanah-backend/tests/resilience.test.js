import test from 'node:test';
import assert from 'node:assert/strict';
import { CircuitBreaker, withRetryJitter, withTimeout } from '../services/resilience.js';
import { getCookieSameSite, getSecureCookieOptions } from '../config/env.js';

test('1. withTimeout resolves fast ops and rejects slow ops with 504 ETIMEDOUT', async () => {
  const ok = await withTimeout(() => Promise.resolve('fast'), 200, 'fast-op');
  assert.equal(ok, 'fast');

  await assert.rejects(
    () => withTimeout(() => new Promise((r) => setTimeout(r, 200)), 30, 'slow-op'),
    (err) => err.code === 'ETIMEDOUT' && err.status === 504
  );
});

test('2. withRetryJitter retries transient failures and stops on non-retryable errors', async () => {
  let calls = 0;
  const val = await withRetryJitter(
    async () => {
      calls += 1;
      if (calls < 3) throw new Error('transient');
      return 'recovered';
    },
    { retries: 3, baseDelayMs: 1, maxDelayMs: 5, sleep: async () => {} }
  );
  assert.equal(val, 'recovered');
  assert.equal(calls, 3);

  let nonRetryCalls = 0;
  await assert.rejects(() =>
    withRetryJitter(
      async () => {
        nonRetryCalls += 1;
        const e = new Error('bad input');
        e.retryable = false;
        throw e;
      },
      { retries: 3, shouldRetry: (e) => e.retryable !== false, sleep: async () => {} }
    )
  );
  assert.equal(nonRetryCalls, 1);
});

test('3. CircuitBreaker transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED', async () => {
  let clock = 1000;
  const breaker = new CircuitBreaker({
    name: 'razorpay',
    failureThreshold: 2,
    cooldownMs: 5000,
    now: () => clock
  });

  await assert.rejects(() =>
    breaker.exec(async () => {
      throw new Error('down1');
    })
  );
  await assert.rejects(() =>
    breaker.exec(async () => {
      throw new Error('down2');
    })
  );
  assert.equal(breaker.state, 'OPEN');

  await assert.rejects(
    () => breaker.exec(async () => 'should-not-run'),
    (err) => err.code === 'ECIRCUITOPEN' && err.status === 503
  );

  // Advance clock past cooldown -> HALF_OPEN probe succeeds -> CLOSED
  clock += 6000;
  const res = await breaker.exec(async () => 'ok');
  assert.equal(res, 'ok');
  assert.equal(breaker.state, 'CLOSED');
});

test('4. Cookie policy defaults to SameSite=Lax and honors COOKIE_SAMESITE rollback flag', () => {
  const prev = process.env.COOKIE_SAMESITE;
  try {
    delete process.env.COOKIE_SAMESITE;
    assert.equal(getCookieSameSite(), 'lax');
    assert.equal(getSecureCookieOptions().sameSite, 'lax');

    process.env.COOKIE_SAMESITE = 'strict';
    assert.equal(getSecureCookieOptions().sameSite, 'strict');

    process.env.COOKIE_SAMESITE = 'none';
    const opts = getSecureCookieOptions();
    assert.equal(opts.sameSite, 'none');
    assert.equal(opts.secure, true);
  } finally {
    if (prev === undefined) delete process.env.COOKIE_SAMESITE;
    else process.env.COOKIE_SAMESITE = prev;
  }
});
