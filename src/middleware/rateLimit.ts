import type { Request, RequestHandler } from "express";
import { AppError } from "../utils/errors";

const windows = new Map<string, { count: number; resetAt: number }>();

/** A fixed window kept in memory: it applies per server process and resets on restart. */
export function rateLimit(name: string, limit: number, windowMs: number, key: (req: Request) => string): RequestHandler {
  return (req, res, next) => {
    const now = Date.now();
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
    }
    const id = `${name}:${key(req)}`;
    let window = windows.get(id);
    if (!window || window.resetAt <= now) windows.set(id, (window = { count: 0, resetAt: now + windowMs }));
    if (++window.count > limit) {
      res.set("Retry-After", String(Math.ceil((window.resetAt - now) / 1000)));
      throw new AppError(429, "Too many requests. Try again shortly.");
    }
    next();
  };
}

export const resetRateLimits = () => windows.clear();
