/**
 * Unified Zod validation middleware for Express request boundaries.
 * Replaces ad-hoc manual and express-validator checks incrementally.
 */
export const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body || {});
  if (!result.success) {
    const first = result.error.issues[0];
    return res.status(400).json({
      error: first?.message || 'Validation failed.',
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    });
  }
  req.validatedBody = result.data;
  return next();
};

export const validateQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query || {});
  if (!result.success) {
    return res
      .status(400)
      .json({ error: result.error.issues[0]?.message || 'Invalid query parameters.' });
  }
  req.validatedQuery = result.data;
  return next();
};
