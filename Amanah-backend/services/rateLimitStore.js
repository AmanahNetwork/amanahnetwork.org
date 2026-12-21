import RateLimitRecord from '../models/RateLimitRecord.js';
import { connectDB } from '../config/db.js';
import logger from '../utils/logger.js';

export const createMongoStore = (windowMs) => {
  if (!process.env.MONGO_URI) return undefined;
  return {
    localKeys: false,
    async increment(key) {
      try {
        await connectDB();
        const now = new Date();
        const nextReset = new Date(now.getTime() + windowMs);

        const doc = await RateLimitRecord.findOneAndUpdate(
          { key },
          [
            {
              $set: {
                hits: {
                  $cond: [
                    { $or: [{ $eq: ['$expiresAt', null] }, { $lte: ['$expiresAt', now] }] },
                    1,
                    { $add: [{ $ifNull: ['$hits', 0] }, 1] }
                  ]
                },
                expiresAt: {
                  $cond: [
                    { $or: [{ $eq: ['$expiresAt', null] }, { $lte: ['$expiresAt', now] }] },
                    nextReset,
                    '$expiresAt'
                  ]
                }
              }
            }
          ],
          { upsert: true, new: true, updatePipeline: true }
        );

        return {
          totalHits: doc.hits,
          resetTime: doc.expiresAt
        };
      } catch (err) {
        logger.error({ err: err?.message || err }, 'RateLimit store increment error');
        return {
          totalHits: Number.MAX_SAFE_INTEGER,
          resetTime: new Date(Date.now() + windowMs)
        };
      }
    },
    async decrement(key) {
      try {
        await connectDB();
        await RateLimitRecord.updateOne({ key, hits: { $gt: 0 } }, { $inc: { hits: -1 } });
      } catch (err) {
        logger.error({ err: err?.message || err }, 'RateLimit store decrement error');
      }
    },
    async resetKey(key) {
      try {
        await connectDB();
        await RateLimitRecord.deleteOne({ key });
      } catch (err) {
        logger.error({ err: err?.message || err }, 'RateLimit store reset error');
      }
    }
  };
};