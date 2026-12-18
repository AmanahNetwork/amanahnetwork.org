import RateLimitRecord from '../models/RateLimitRecord.js';
import { connectDB } from '../config/db.js';

export const createMongoStore = (windowMs) => {
  if (!process.env.MONGO_URI) return undefined;
  return {
    localKeys: false,
    async increment(key) {
      try {
        await connectDB();
        const now = new Date();
        const nextReset = new Date(now.getTime() + windowMs);

        // Single atomic pipeline update avoids race conditions between expiry reset and increment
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
          { upsert: true, new: true }
        );

        return {
          totalHits: doc.hits,
          resetTime: doc.expiresAt
        };
      } catch (err) {
        console.error('[RateLimit Store Error]', err?.message || err);
        return { totalHits: 1, resetTime: new Date(Date.now() + windowMs) };
      }
    },
    async decrement(key) {
      try {
        await connectDB();
        await RateLimitRecord.updateOne(
          { key, hits: { $gt: 0 } },
          { $inc: { hits: -1 } }
        );
      } catch (err) {
        console.error('[RateLimit Decrement Error]', err?.message || err);
      }
    },
    async resetKey(key) {
      try {
        await connectDB();
        await RateLimitRecord.deleteOne({ key });
      } catch (err) {
        console.error('[RateLimit Reset Error]', err?.message || err);
      }
    }
  };
};
