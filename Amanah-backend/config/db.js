import mongoose from 'mongoose';
import logger from '../utils/logger.js';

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

    connectPromise = mongoose
      .connect(mongoUri, {
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 45000,
        bufferCommands: false,
        maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE || 20)
      })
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