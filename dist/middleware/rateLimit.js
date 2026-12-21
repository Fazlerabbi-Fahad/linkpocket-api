"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resetRateLimits = void 0;
exports.rateLimit = rateLimit;
const errors_1 = require("../utils/errors");
const windows = new Map();
/** A fixed window kept in memory: it applies per server process and resets on restart. */
function rateLimit(name, limit, windowMs, key) {
    return (req, res, next) => {
        const now = Date.now();
        if (windows.size > 10_000) {
            for (const [k, w] of windows)
                if (w.resetAt <= now)
                    windows.delete(k);
        }
        const id = `${name}:${key(req)}`;
        let window = windows.get(id);
        if (!window || window.resetAt <= now)
            windows.set(id, (window = { count: 0, resetAt: now + windowMs }));
        if (++window.count > limit) {
            res.set("Retry-After", String(Math.ceil((window.resetAt - now) / 1000)));
            throw new errors_1.AppError(429, "Too many requests. Try again shortly.");
        }
        next();
    };
}
const resetRateLimits = () => windows.clear();
exports.resetRateLimits = resetRateLimits;
