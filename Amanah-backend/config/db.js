import mongoose from 'mongoose';
import logger from '../utils/logger.js';
import { CircuitBreaker } from '../services/resilience.js';

const DEFAULT_SERVER_SELECTION_MS = 4000;
const DEFAULT_SOCKET_TIMEOUT_MS = 10000;
const DEFAULT_CONNECT_TIMEOUT_MS = 4000;
const DEFAULT_MAX_TIME_MS = 5000;
const DEFAULT_MAX_POOL_SIZE = 5;
const MONGO_BREAKER_COOLDOWN_MS = 10000;

/**
 * @param {string | undefined} raw
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 */
const parseBoundedMs = (raw, fallback, min, max) => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

export const getMongoTimeouts = () => ({
  serverSelectionTimeoutMS: parseBoundedMs(
    process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS,
    DEFAULT_SERVER_SELECTION_MS,
    1000,
    30000
  ),
  socketTimeoutMS: parseBoundedMs(
    process.env.MONGO_SOCKET_TIMEOUT_MS,
    DEFAULT_SOCKET_TIMEOUT_MS,
    1000,
    60000
  ),
  connectTimeoutMS: parseBoundedMs(
    process.env.MONGO_CONNECT_TIMEOUT_MS,
    DEFAULT_CONNECT_TIMEOUT_MS,
    1000,
    30000
  ),
  maxTimeMS: parseBoundedMs(process.env.MONGO_MAX_TIME_MS, DEFAULT_MAX_TIME_MS, 500, 30000)
});

export const getMongoMaxTimeMs = () => getMongoTimeouts().maxTimeMS;

const mongoBreaker = new CircuitBreaker({
  name: 'mongodb',
  failureThreshold: 3,
  cooldownMs: MONGO_BREAKER_COOLDOWN_MS
});

/** Non-mutating check so middleware does not prematurely flip OPEN -> HALF_OPEN. */
export const isMongoCircuitOpen = () =>
  mongoBreaker.state === 'OPEN' && Date.now() - mongoBreaker.openedAt < mongoBreaker.cooldownMs;

export const resetMongoCircuit = () => {
  mongoBreaker.state = 'CLOSED';
  mongoBreaker.failures = 0;
  mongoBreaker.openedAt = 0;
};

let queryTimeoutPluginApplied = false;
const applyMaxTimePlugin = () => {
  if (queryTimeoutPluginApplied) return;
  queryTimeoutPluginApplied = true;
  /** @param {import('mongoose').Schema} schema */
  const plugin = (schema) => {
    /** @this {import('mongoose').Query<unknown, unknown>} */
    function setQueryMaxTime() {
      if (this.getOptions?.().maxTimeMS === undefined) {
        this.maxTimeMS(getMongoMaxTimeMs());
      }
    }
    schema.pre(['find', 'findOne', 'countDocuments', 'findOneAndUpdate'], setQueryMaxTime);
    /** @this {import('mongoose').Aggregate<unknown>} */
    function setAggregateMaxTime() {
      if (this.options?.maxTimeMS === undefined) {
        this.option({ maxTimeMS: getMongoMaxTimeMs() });
      }
    }
    schema.pre('aggregate', setAggregateMaxTime);
  };
  mongoose.plugin(plugin);
};

/** @type {Promise<import('mongoose').Connection> | null} */
let connectPromise = null;

/** @param {string} mongoUri */
const buildConnectOptions = (mongoUri) => {
  const maxPoolRaw = Number(process.env.MONGO_MAX_POOL_SIZE || DEFAULT_MAX_POOL_SIZE);
  const maxPoolSize =
    Number.isFinite(maxPoolRaw) && maxPoolRaw > 0 ? Math.floor(maxPoolRaw) : DEFAULT_MAX_POOL_SIZE;
  const timeouts = getMongoTimeouts();
  const isProd = process.env.NODE_ENV === 'production';
  return {
    mongoUri,
    connectOptions: /** @type {import('mongoose').ConnectOptions} */ (
      /** @type {unknown} */ ({
        serverSelectionTimeoutMS: timeouts.serverSelectionTimeoutMS,
        socketTimeoutMS: timeouts.socketTimeoutMS,
        connectTimeoutMS: timeouts.connectTimeoutMS,
        maxIdleTimeMS: 30000,
        bufferCommands: false,
        maxPoolSize,
        // Disable automatic index builds in production; run scripts/migrate-indexes.mjs manually
        autoIndex: !isProd
      })
    )
  };
};

export const connectDB = async () => {
  applyMaxTimePlugin();
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!connectPromise) {
    const mongoUri = (process.env.MONGO_URI || '').trim();
    if (!mongoUri) {
      throw new Error('MONGO_URI environment variable is missing.');
    }
    const { connectOptions } = buildConnectOptions(mongoUri);
    connectPromise = mongoBreaker
      .exec(() => mongoose.connect(mongoUri, connectOptions))
      .then(() => {
        logger.info('Connected to MongoDB Atlas');
        return mongoose.connection;
      })
      .catch((err) => {
        logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Database connection failure');
        throw err;
      })
      .finally(() => {
        connectPromise = null;
      });
  }

  return connectPromise;
};
