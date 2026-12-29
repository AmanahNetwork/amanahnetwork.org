/**
 * Lightweight Server-Timing header middleware (no external dependencies).
 * Emits `Server-Timing: total;dur=<ms>` so bottlenecks are visible in browser
 * DevTools, curl, and k6 logs without exposing PII or internals.
 * @type {RequestHandler}
 */
export const serverTimingMiddleware = (_req, res, next) => {
  const startMs = Date.now();
  const originalWriteHead = res.writeHead;
  if (typeof originalWriteHead !== 'function') {
    next();
    return;
  }

  /** @type {(...args: unknown[]) => unknown} */
  res.writeHead = function writeHeadWithTiming(...args) {
    if (!res.headersSent) {
      const elapsedMs = Math.max(0, Date.now() - startMs);
      const existing = res.getHeader('Server-Timing');
      const totalMetric = `total;dur=${elapsedMs}`;
      res.setHeader(
        'Server-Timing',
        existing ? `${String(existing)}, ${totalMetric}` : totalMetric
      );
    }
    return Reflect.apply(originalWriteHead, res, args);
  };

  next();
};
