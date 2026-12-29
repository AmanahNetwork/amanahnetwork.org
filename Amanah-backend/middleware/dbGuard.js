import { isMongoCircuitOpen } from '../config/db.js';

const BYPASS_PATHS = new Set(['/api/health', '/api/ready', '/api/csrf-token']);

/**
 * Fast-fails DB-backed API routes with 503 + Retry-After while the MongoDB
 * circuit breaker is OPEN, preventing serverless pileups during outages.
 * @type {RequestHandler}
 */
export const dbGuard = (req, res, next) => {
  if (BYPASS_PATHS.has(req.path)) {
    return next();
  }
  if (isMongoCircuitOpen()) {
    res.setHeader('Retry-After', '5');
    return res.status(503).json({
      error: 'Database temporarily unavailable. Please retry shortly.'
    });
  }
  return next();
};
