"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExtensionToken = exports.EXTENSION_TOKEN_IDLE_MS = void 0;
const mongoose_1 = require("mongoose");
/** A token stops working after this long without being used. */
exports.EXTENSION_TOKEN_IDLE_MS = 180 * 24 * 60 * 60 * 1000;
const extensionTokenSchema = new mongoose_1.Schema({
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // SHA-256 of the token. The token itself is never stored.
    tokenHash: { type: String, required: true, unique: true },
    name: { type: String, required: true, maxlength: 60 },
    lastUsedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
}, { timestamps: true });
exports.ExtensionToken = (0, mongoose_1.model)("ExtensionToken", extensionTokenSchema);
