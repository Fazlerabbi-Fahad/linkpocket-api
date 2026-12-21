"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireFeature = void 0;
const entitlements_1 = require("../services/entitlements");
/** Use after requireAuth. */
const requireFeature = (feature) => async (req, _res, next) => {
    await (0, entitlements_1.assertFeature)(req.user, feature);
    next();
};
exports.requireFeature = requireFeature;
