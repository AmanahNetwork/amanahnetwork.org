import mongoose from 'mongoose';
import logger from '../utils/logger.js';

/** @type {Promise<import('mongoose').Connection> | null} */
let connectPromise = null;

export const connectDB = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!connectPromise) {
    const mongoUri = (process.env.MONGO_URI || '').trim();
    if (!mongoUri) {
      throw new Error('MONGO_URI environment variable is missing.');
    }

    const maxPoolSize = Number(process.env.MONGO_MAX_POOL_SIZE || 5);
    const isProd = process.env.NODE_ENV === 'production';

    /** @type {import('mongoose').ConnectOptions} */
    const connectOptions = /** @type {import('mongoose').ConnectOptions} */ (
      /** @type {unknown} */ ({
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 45000,
        maxIdleTimeMS: 30000,
        bufferCommands: false,
        maxPoolSize: Number.isFinite(maxPoolSize) && maxPoolSize > 0 ? maxPoolSize : 5,
        // Disable automatic index builds in production; run scripts/migrate-indexes.mjs manually
        autoIndex: !isProd
      })
    );

    connectPromise = mongoose
      .connect(mongoUri, connectOptions)
      .then(() => {
        logger.info('Connected to MongoDB Atlas');
        return mongoose.connection;
      })
      .catch((err) => {
        logger.error({ err: err.message }, 'Database connection failure');
        throw err;
      })
      .finally(() => {
        connectPromise = null;
      });
  }

  return connectPromise;
};
