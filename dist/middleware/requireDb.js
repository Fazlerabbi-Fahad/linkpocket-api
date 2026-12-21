"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireDb = void 0;
const connect_1 = require("../db/connect");
const errors_1 = require("../utils/errors");
/** Fail fast instead of letting queries queue while the database is unreachable. */
const requireDb = (_req, _res, next) => {
    if (!(0, connect_1.isDbConnected)())
        throw new errors_1.AppError(503, "Database unavailable, try again shortly");
    next();
};
exports.requireDb = requireDb;
