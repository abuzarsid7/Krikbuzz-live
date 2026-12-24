import type { Request, RequestHandler } from 'express';
import { AppError } from './errorHandler.js';

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  keyGenerator?: (req: Request) => string;
}

export interface SlidingWindowRateLimiter {
  middleware: RequestHandler;
  check: (key: string, now?: number) => { allowed: boolean; retryAfterMs: number };
  reset: () => void;
}

export function createSlidingWindowRateLimiter(
  options: RateLimiterOptions,
): SlidingWindowRateLimiter {
  const { maxRequests, windowMs, keyGenerator } = options;
  const buckets = new Map<string, number[]>();

  function check(key: string, now = Date.now()): { allowed: boolean; retryAfterMs: number } {
    const cutoff = now - windowMs;
    const timestamps = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0] ?? now;
      const retryAfterMs = Math.max(1, oldest + windowMs - now);
      buckets.set(key, timestamps);
      return { allowed: false, retryAfterMs };
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    return { allowed: true, retryAfterMs: 0 };
  }

  const middleware: RequestHandler = (req, res, next) => {
    const key = keyGenerator
      ? keyGenerator(req)
      : req.user?.sub ?? req.ip ?? 'anonymous';

    const result = check(key);
    if (!result.allowed) {
      const retryAfterSeconds = Math.ceil(result.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(
        new AppError(
          429,
          `Rate limit exceeded. Maximum ${maxRequests} messages per ${windowMs / 1000} seconds.`,
          'RATE_LIMITED',
        ),
      );
      return;
    }

    next();
  };

  return {
    middleware,
    check,
    reset: () => buckets.clear(),
  };
}

// PRD M5: 5 messages per user per 10 seconds
export const chatRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 5,
  windowMs: 10_000,
  keyGenerator: (req) => req.user?.sub ?? req.ip ?? 'anonymous',
});
