"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureTeam = ensureTeam;
const plans_1 = require("../config/plans");
const Team_1 = require("../models/Team");
/** The team a Team subscriber owns, created the first time. */
async function ensureTeam(owner) {
    return Team_1.Team.findOneAndUpdate({ ownerId: owner._id }, { $setOnInsert: { name: `${owner.name}'s team`.slice(0, 100), seats: plans_1.PLANS.team.seats } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true });
}
