import { Redis } from '@upstash/redis';
import { CircuitBreaker, withTimeout } from './resilience.js';
import logger from '../utils/logger.js';

const redisBreaker = new CircuitBreaker({
  name: 'upstash-redis',
  failureThreshold: 3,
  cooldownMs: 15000
});
const REDIS_TIMEOUT_MS = 1500;

// Atomic fixed-window counter: increments key, sets expiry on first hit, returns [hits, pttlMs]
const INCR_WITH_EXPIRE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

const MAX_LOCAL_FALLBACK_KEYS = 10000;

/** @type {Redis | null} */
let cachedClient = null;
let cachedUrl = '';
let cachedToken = '';

/** @returns {Redis | null} */
const getRedisClient = () => {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;

  if (cachedClient && cachedUrl === url && cachedToken === token) {
    return cachedClient;
  }
  cachedUrl = url;
  cachedToken = token;
  cachedClient = new Redis({ url, token });
  return cachedClient;
};

/** @param {number} windowMs */
const createBoundedMemoryFallback = (windowMs) => {
  /** @type {Map<string, { hits: number, expiresAt: number }>} */
  const map = new Map();

  /** @param {number} now */
  const pruneIfNeeded = (now) => {
    if (map.size < MAX_LOCAL_FALLBACK_KEYS) return;
    for (const [k, v] of map.entries()) {
      if (v.expiresAt <= now) map.delete(k);
    }
    if (map.size >= MAX_LOCAL_FALLBACK_KEYS) {
      map.clear();
    }
  };

  return {
    /** @param {string} key */
    increment(key) {
      const now = Date.now();
      const entry = map.get(key);
      if (!entry || entry.expiresAt <= now) {
        pruneIfNeeded(now);
        const next = { hits: 1, expiresAt: now + windowMs };
        map.set(key, next);
        return { totalHits: 1, resetTime: new Date(next.expiresAt) };
      }
      entry.hits += 1;
      return { totalHits: entry.hits, resetTime: new Date(entry.expiresAt) };
    },
    /** @param {string} key */
    decrement(key) {
      const entry = map.get(key);
      if (entry && entry.hits > 0) entry.hits -= 1;
    },
    /** @param {string} key */
    resetKey(key) {
      map.delete(key);
    }
  };
};

/**
 * @param {'local-fallback' | 'fail-closed'} failurePolicy
 * @param {ReturnType<typeof createBoundedMemoryFallback>} localFallback
 * @param {string} namespacedKey
 * @param {number} windowMs
 */
const applyIncrementFailurePolicy = (failurePolicy, localFallback, namespacedKey, windowMs) => {
  if (failurePolicy === 'fail-closed') {
    return { totalHits: Number.MAX_SAFE_INTEGER, resetTime: new Date(Date.now() + windowMs) };
  }
  return localFallback.increment(namespacedKey);
};

/**
 * @param {unknown} result
 * @param {number} windowMs
 */
const parseRedisIncrementResult = (result, windowMs) => {
  const rawHits = Array.isArray(result) ? Number(result[0]) : 1;
  const rawTtl = Array.isArray(result) ? Number(result[1]) : windowMs;
  const totalHits = Number.isFinite(rawHits) && rawHits > 0 ? rawHits : 1;
  const ttlMs = Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : windowMs;
  return { totalHits, resetTime: new Date(Date.now() + ttlMs) };
};

/**
 * @param {string} tier
 * @returns {boolean}
 */
const shouldUseL1Memory = (tier) =>
  tier === 'l1-read' && process.env.TWO_TIER_RATE_LIMIT === 'true';

/**
 * @param {string} prefix
 * @param {ReturnType<typeof createBoundedMemoryFallback>} localFallback
 */
const createL1ReadStore = (prefix, localFallback) => ({
  localKeys: true,
  prefix: `${prefix}:l1:`,
  /** @param {string} key */
  async increment(key) {
    return localFallback.increment(`l1:${prefix}:${key}`);
  },
  /** @param {string} key */
  async decrement(key) {
    localFallback.decrement(`l1:${prefix}:${key}`);
  },
  /** @param {string} key */
  async resetKey(key) {
    localFallback.resetKey(`l1:${prefix}:${key}`);
  }
});

/** @returns {boolean} */
const hasUpstashConfig = () =>
  Boolean(
    (process.env.UPSTASH_REDIS_REST_URL || '').trim() &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
  );

/**
 * Create an Upstash Redis store for express-rate-limit with a tiered failure policy:
 * - 'fail-closed' (vault, transfers): blocks requests on Redis failure so security gates cannot be bypassed.
 * - 'local-fallback' (auth, otp, payments, api, contact): degrades to a bounded per-instance memory limiter
 *   so legitimate traffic survives brief Redis outages while emitting error logs for alerting.
 * - tier 'l1-read' + TWO_TIER_RATE_LIMIT=true: uses bounded in-memory L1 for low-risk read/health limiters
 *   to avoid Redis round trips and save Upstash quota. Rollback: unset TWO_TIER_RATE_LIMIT or set to 'false'.
 * @param {number} windowMs
 * @param {{
 *   prefix?: string,
 *   failurePolicy?: 'local-fallback' | 'fail-closed',
 *   tier?: 'redis' | 'l1-read'
 * }} [options]
 */
export const createRedisRateLimitStore = (
  windowMs,
  { prefix = 'rl', failurePolicy = 'local-fallback', tier = 'redis' } = {}
) => {
  const localFallback = createBoundedMemoryFallback(windowMs);
  if (shouldUseL1Memory(tier)) return createL1ReadStore(prefix, localFallback);

  // In non-production without Redis configured, use express-rate-limit's default MemoryStore cleanly
  if (!hasUpstashConfig() && process.env.NODE_ENV !== 'production') {
    return undefined;
  }

  return {
    localKeys: false,
    prefix: `${prefix}:`,
    /** @param {string} key */
    async increment(key) {
      const redis = getRedisClient();
      const namespacedKey = `amanah:rl:${prefix}:${key}`;

      if (!redis) {
        logger.error(
          { prefix, failurePolicy },
          'Upstash Redis not configured in production; applying rate-limit failure policy'
        );
        return applyIncrementFailurePolicy(failurePolicy, localFallback, namespacedKey, windowMs);
      }

      try {
        const result = await redisBreaker.exec(() =>
          withTimeout(
            () => redis.eval(INCR_WITH_EXPIRE_LUA, [namespacedKey], [String(windowMs)]),
            REDIS_TIMEOUT_MS,
            'upstash.redis.eval'
          )
        );
        return parseRedisIncrementResult(result, windowMs);
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : err, prefix, failurePolicy },
          'Upstash Redis rate-limit increment failed; applying failure policy'
        );
        return applyIncrementFailurePolicy(failurePolicy, localFallback, namespacedKey, windowMs);
      }
    },
    /** @param {string} key */
    async decrement(key) {
      const redis = getRedisClient();
      const namespacedKey = `amanah:rl:${prefix}:${key}`;
      if (!redis) {
        localFallback.decrement(namespacedKey);
        return;
      }
      try {
        const val = await redisBreaker.exec(() =>
          withTimeout(() => redis.decr(namespacedKey), REDIS_TIMEOUT_MS, 'upstash.redis.decr')
        );
        if (typeof val === 'number' && val < 0) {
          await redisBreaker.exec(() =>
            withTimeout(() => redis.del(namespacedKey), REDIS_TIMEOUT_MS, 'upstash.redis.del')
          );
        }
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : err, prefix },
          'Upstash Redis rate-limit decrement failed'
        );
        localFallback.decrement(namespacedKey);
      }
    },
    /** @param {string} key */
    async resetKey(key) {
      const redis = getRedisClient();
      const namespacedKey = `amanah:rl:${prefix}:${key}`;
      if (!redis) {
        localFallback.resetKey(namespacedKey);
        return;
      }
      try {
        await redisBreaker.exec(() =>
          withTimeout(() => redis.del(namespacedKey), REDIS_TIMEOUT_MS, 'upstash.redis.del')
        );
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : err, prefix },
          'Upstash Redis rate-limit reset failed'
        );
        localFallback.resetKey(namespacedKey);
      }
    }
  };
};
