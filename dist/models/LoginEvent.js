"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LoginEvent = void 0;
const mongoose_1 = require("mongoose");
const loginEventSchema = new mongoose_1.Schema({
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true },
    success: { type: Boolean, required: true },
    // Truncated, never the full address (see utils/ip.ts).
    ip: { type: String, default: null },
    country: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 300 },
    // Why a login failed: "password" or "suspended".
    reason: { type: String, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });
loginEventSchema.index({ createdAt: -1 });
loginEventSchema.index({ userId: 1, createdAt: -1 });
// Old events are only useful for the 30-day stats; keep a year.
loginEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });
exports.LoginEvent = (0, mongoose_1.model)("LoginEvent", loginEventSchema);
