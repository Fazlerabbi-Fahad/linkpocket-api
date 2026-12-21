"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorHandler = exports.notFound = void 0;
const zod_1 = require("zod");
const notFound = (_req, res) => {
    res.status(404).json({ error: "Not found" });
};
exports.notFound = notFound;
/** Every error response has the shape { error, fields? }. */
const errorHandler = (err, req, res, next) => {
    if (res.headersSent)
        return next(err);
    if (err instanceof zod_1.ZodError) {
        res.status(400).json({ error: "Validation failed", fields: zod_1.z.flattenError(err).fieldErrors });
        return;
    }
    // MongoDB duplicate key from one of the unique indexes.
    if (err?.code === 11000) {
        const keys = err.keyPattern ?? {};
        const message = keys.email
            ? "An account with that email already exists"
            : keys.normalizedUrl
                ? "You already saved this link"
                : "That already exists";
        res.status(409).json({ error: message });
        return;
    }
    // AppError and body-parser errors carry a 4xx/503 status with a safe message.
    const status = typeof err?.status === "number" ? err.status : 500;
    if (status >= 500 && status !== 503)
        console.error("[error]", req.originalUrl.startsWith("/api/extension") ? err?.name : err);
    res.status(status).json({
        error: status === 500 ? "Something went wrong" : err.message,
        ...(typeof err?.code === "string" && status < 500 && { code: err.code }),
    });
};
exports.errorHandler = errorHandler;
