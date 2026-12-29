import mongoose from 'mongoose';
import { connectDB, isMongoCircuitOpen } from '../config/db.js';
import { withTimeout } from '../services/resilience.js';
import { verifyRequiredUniqueIndexes } from '../utils/indexHealth.js';
import logger from '../utils/logger.js';

const READY_TIMEOUT_MS = 2500;

/**
 * @param {boolean} dbReady
 * @param {{ ok: boolean, missing: string[] }} indexCheck
 */
export const getIndexCheckStatus = (dbReady, indexCheck) => {
  if (!dbReady) return 'skipped';
  return indexCheck.ok ? 'ok' : 'missing';
};

export const isRedisConfigured = () =>
  Boolean(
    (process.env.UPSTASH_REDIS_REST_URL || '').trim() &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
  );

/** @param {string | undefined} requestId */
const ensureDbConnectedForReady = async (requestId) => {
  if (
    mongoose.connection.readyState === 1 ||
    !(process.env.MONGO_URI || '').trim() ||
    isMongoCircuitOpen()
  ) {
    return;
  }
  try {
    await connectDB();
  } catch (err) {
    logger.warn(
      { requestId, err: err instanceof Error ? err.message : String(err) },
      'Readiness DB connect attempt failed'
    );
  }
};

/** @param {string | undefined} requestId */
export const evaluateReadiness = async (requestId) => {
  try {
    return await withTimeout(
      async () => {
        await ensureDbConnectedForReady(requestId);
        const dbReady = mongoose.connection.readyState === 1;
        const indexCheck = dbReady
          ? await verifyRequiredUniqueIndexes()
          : { ok: false, missing: [] };
        return { dbReady, indexCheck, timedOut: false };
      },
      READY_TIMEOUT_MS,
      'readiness check'
    );
  } catch (err) {
    logger.warn(
      { requestId, err: err instanceof Error ? err.message : String(err) },
      'Readiness check exceeded timeout'
    );
    return { dbReady: false, indexCheck: { ok: false, missing: [] }, timedOut: true };
  }
};
