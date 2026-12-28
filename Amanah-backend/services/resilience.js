/**
 * Reusable serverless-safe resilience primitives (zero external deps):
 * timeout bounding, retry with exponential backoff + jitter, and circuit breaker.
 */

export function withTimeout(promiseFactory, timeoutMs = 5000, label = 'operation') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      err.status = 504;
      reject(err);
    }, timeoutMs);
  });

  return Promise.race([Promise.resolve().then(promiseFactory), timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
}

export async function withRetryJitter(
  fn,
  {
    retries = 2,
    baseDelayMs = 100,
    maxDelayMs = 1500,
    shouldRetry = () => true,
    sleep = defaultSleep
  } = {}
) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !shouldRetry(err)) {
        throw err;
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jittered = Math.floor(Math.random() * exp) + Math.floor(exp / 2);
      await sleep(Math.min(maxDelayMs, jittered));
    }
  }
  throw lastErr;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CircuitBreaker {
  constructor({
    name = 'external',
    failureThreshold = 3,
    cooldownMs = 30000,
    now = Date.now
  } = {}) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.now = now;
    this.state = 'CLOSED';
    this.failures = 0;
    this.openedAt = 0;
  }

  canAttempt() {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN' && this.now() - this.openedAt >= this.cooldownMs) {
      this.state = 'HALF_OPEN';
      return true;
    }
    return this.state === 'HALF_OPEN';
  }

  async exec(fn) {
    if (!this.canAttempt()) {
      const err = new Error(`Circuit breaker "${this.name}" is OPEN`);
      err.code = 'ECIRCUITOPEN';
      err.status = 503;
      throw err;
    }

    try {
      const result = await fn();
      this.failures = 0;
      this.state = 'CLOSED';
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= this.failureThreshold || this.state === 'HALF_OPEN') {
        this.state = 'OPEN';
        this.openedAt = this.now();
      }
      throw err;
    }
  }
}
