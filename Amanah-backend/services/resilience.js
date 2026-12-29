// @ts-check
/**
 * Reusable serverless-safe resilience primitives (zero external deps):
 * timeout bounding, retry with exponential backoff + jitter, and circuit breaker.
 */

/**
 * @template T
 * @param {() => Promise<T>} promiseFactory
 * @param {number} [timeoutMs]
 * @param {string} [label]
 * @returns {Promise<T>}
 */
export function withTimeout(promiseFactory, timeoutMs = 5000, label = 'operation') {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      /** @type {Error & { code?: string, status?: number }} */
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

/**
 * @param {number} attempt
 * @param {number} baseDelayMs
 * @param {number} maxDelayMs
 */
const computeJitterDelay = (attempt, baseDelayMs, maxDelayMs) => {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const jittered = Math.floor(Math.random() * exp) + Math.floor(exp / 2);
  return Math.min(maxDelayMs, jittered);
};

/**
 * @param {Partial<{
 *   retries: number,
 *   baseDelayMs: number,
 *   maxDelayMs: number,
 *   shouldRetry: (err: unknown) => boolean,
 *   sleep: (ms: number) => Promise<void>
 * }>} [options]
 */
const normalizeRetryOptions = (options = {}) => ({
  retries: options.retries ?? 2,
  baseDelayMs: options.baseDelayMs ?? 100,
  maxDelayMs: options.maxDelayMs ?? 1500,
  shouldRetry: options.shouldRetry ?? (() => true),
  sleep: options.sleep ?? defaultSleep
});

/**
 * @template T
 * @param {(attempt: number) => Promise<T>} fn
 * @param {{
 *   retries?: number,
 *   baseDelayMs?: number,
 *   maxDelayMs?: number,
 *   shouldRetry?: (err: unknown) => boolean,
 *   sleep?: (ms: number) => Promise<void>
 * }} [options]
 * @returns {Promise<T>}
 */
export async function withRetryJitter(fn, options = {}) {
  const { retries, baseDelayMs, maxDelayMs, shouldRetry, sleep } = normalizeRetryOptions(options);

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !shouldRetry(err)) {
        throw err;
      }
      await sleep(computeJitterDelay(attempt, baseDelayMs, maxDelayMs));
    }
  }
  throw lastErr;
}

/** @param {number} ms */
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

  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async exec(fn) {
    if (!this.canAttempt()) {
      /** @type {Error & { code?: string, status?: number }} */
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
