"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkLinkLimit = exports.limitReached = void 0;
exports.overLinkCap = overLinkCap;
const plans_1 = require("../config/plans");
const Link_1 = require("../models/Link");
const entitlements_1 = require("../services/entitlements");
const limitReached = (plan) => (0, entitlements_1.planLimit)(`Your ${plans_1.PLANS[plan].name} plan is limited to ${plans_1.PLANS[plan].linkCap} links. Upgrade or delete some to save more.`);
exports.limitReached = limitReached;
/** The plan if saving "extra" more links would pass its cap, otherwise null. */
async function overLinkCap(user, extra = 0) {
    const plan = await (0, entitlements_1.planFor)(user);
    const cap = plans_1.PLANS[plan].linkCap;
    if (cap === Infinity)
        return null;
    return (await Link_1.Link.countDocuments({ userId: user._id })) + extra > cap ? plan : null;
}
/** Use after requireAuth on routes that save a new link. */
const checkLinkLimit = async (req, _res, next) => {
    const plan = await overLinkCap(req.user, 1);
    if (plan)
        throw (0, exports.limitReached)(plan);
    next();
};
exports.checkLinkLimit = checkLinkLimit;
