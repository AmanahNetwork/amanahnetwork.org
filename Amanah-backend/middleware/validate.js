// @ts-check
/**
 * Unified Zod validation middleware for Express request boundaries.
 * Replaces ad-hoc manual checks incrementally.
 */
/** @param {{ safeParse: (input: unknown) => { success: boolean, data?: unknown, error?: { issues: Array<{ path: PropertyKey[], message: string }> } } }} schema */
export const validateBody =
  (schema) =>
  (
    /** @type {{ body?: unknown, validatedBody?: unknown }} */ req,
    /** @type {{ status: (code: number) => { json: (body: unknown) => unknown } }} */ res,
    /** @type {() => unknown} */ next
  ) => {
    const result = schema.safeParse(req.body || {});
    if (!result.success) {
      const issues = result.error?.issues || [];
      const first = issues[0];
      return res.status(400).json({
        error: first?.message || 'Validation failed.',
        issues: issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
      });
    }
    req.validatedBody = result.data;
    return next();
  };

/** @param {{ safeParse: (input: unknown) => { success: boolean, data?: unknown, error?: { issues: Array<{ message: string }> } } }} schema */
export const validateQuery =
  (schema) =>
  (
    /** @type {{ query?: unknown, validatedQuery?: unknown }} */ req,
    /** @type {{ status: (code: number) => { json: (body: unknown) => unknown } }} */ res,
    /** @type {() => unknown} */ next
  ) => {
    const result = schema.safeParse(req.query || {});
    if (!result.success) {
      return res
        .status(400)
        .json({ error: result.error?.issues[0]?.message || 'Invalid query parameters.' });
    }
    req.validatedQuery = result.data;
    return next();
  };
