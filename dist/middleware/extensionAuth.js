"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireExtensionToken = void 0;
const ExtensionToken_1 = require("../models/ExtensionToken");
const User_1 = require("../models/User");
const errors_1 = require("../utils/errors");
const tokens_1 = require("../utils/tokens");
/** Authenticates the browser extension. Cookies play no part. */
const requireExtensionToken = async (req, _res, next) => {
    const raw = /^Bearer ([\w-]{20,200})$/.exec(req.get("authorization") ?? "")?.[1];
    const now = new Date();
    // One atomic step, so a token revoked at this moment is never brought back to life.
    const token = raw &&
        (await ExtensionToken_1.ExtensionToken.findOneAndUpdate({ tokenHash: (0, tokens_1.hashToken)(raw), revokedAt: null, expiresAt: { $gt: now } }, { lastUsedAt: now, expiresAt: new Date(now.getTime() + ExtensionToken_1.EXTENSION_TOKEN_IDLE_MS) }, { returnDocument: "after" }));
    const user = token ? await User_1.User.findById(token.userId) : null;
    if (!token || !user)
        throw new errors_1.AppError(401, "Connect the extension to your account again", "invalid_token");
    if (user.disabled)
        throw new errors_1.AppError(403, "This account is disabled", "account_disabled");
    if (!user.emailVerified)
        throw new errors_1.AppError(403, "Verify your email address first", "email_unverified");
    req.user = user;
    req.extensionToken = token;
    next();
};
exports.requireExtensionToken = requireExtensionToken;
