"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireRole = exports.requireAuth = void 0;
const User_1 = require("../models/User");
const errors_1 = require("../utils/errors");
const tokens_1 = require("../utils/tokens");
/** Loads the user on every request, so role changes and deletions apply immediately. */
const requireAuth = async (req, _res, next) => {
    const token = req.cookies?.[tokens_1.AUTH_COOKIE];
    const userId = typeof token === "string" ? (0, tokens_1.readAuthToken)(token) : null;
    const user = userId ? await User_1.User.findById(userId) : null;
    if (!user || user.disabled)
        throw new errors_1.AppError(401, "Not authenticated");
    req.user = user;
    next();
};
exports.requireAuth = requireAuth;
/** Use after requireAuth, e.g. router.use(requireAuth, requireRole("admin")). */
const requireRole = (...roles) => (req, _res, next) => {
    if (!req.user)
        throw new errors_1.AppError(401, "Not authenticated");
    if (!roles.includes(req.user.role))
        throw new errors_1.AppError(403, "Forbidden");
    next();
};
exports.requireRole = requireRole;
