"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.planLimit = exports.ownPlan = void 0;
exports.planFor = planFor;
exports.assertFeature = assertFeature;
const plans_1 = require("../config/plans");
const Team_1 = require("../models/Team");
const User_1 = require("../models/User");
const errors_1 = require("../utils/errors");
/** The user's own subscription, taking an expired grace period into account. */
const ownPlan = (user) => user.planGraceEndsAt && user.planGraceEndsAt.getTime() <= Date.now() ? "free" : user.plan;
exports.ownPlan = ownPlan;
/**
 * What the user can do: their own plan, or their team's while the owner still pays for it.
 * Staff need no subscription: they get the top plan, so every limit and feature check
 * (all of them go through this function) passes for them.
 */
async function planFor(user) {
    if ((0, User_1.isStaff)(user))
        return "team";
    if (user.teamId) {
        const team = await Team_1.Team.findById(user.teamId).select("ownerId");
        const owner = team && (await User_1.User.findById(team.ownerId));
        if (owner && (0, exports.ownPlan)(owner) === "team")
            return "team";
    }
    return (0, exports.ownPlan)(user);
}
/** A refusal the client answers with an upgrade prompt. */
const planLimit = (message, status = 403) => new errors_1.AppError(status, message, "plan_limit");
exports.planLimit = planLimit;
async function assertFeature(user, feature) {
    if (plans_1.PLANS[await planFor(user)].features[feature])
        return;
    const label = { readLater: "Read later", fullTextSearch: "Full-text search", aiWorkspace: "The AI Workspace" }[feature];
    throw (0, exports.planLimit)(`${label} is part of the Pro and Team plans.`);
}
