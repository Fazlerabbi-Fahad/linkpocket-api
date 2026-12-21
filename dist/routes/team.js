"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.teamRouter = void 0;
const express_1 = require("express");
const zod_1 = require("zod");
const env_1 = require("../config/env");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const Team_1 = require("../models/Team");
const User_1 = require("../models/User");
const common_1 = require("../schemas/common");
const entitlements_1 = require("../services/entitlements");
const team_1 = require("../services/team");
const errors_1 = require("../utils/errors");
const mailer_1 = require("../utils/mailer");
const tokens_1 = require("../utils/tokens");
exports.teamRouter = (0, express_1.Router)();
exports.teamRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
async function ownedTeam(user) {
    if ((0, entitlements_1.ownPlan)(user) !== "team")
        throw (0, entitlements_1.planLimit)("Managing a team needs the Team plan.");
    return (0, team_1.ensureTeam)(user);
}
const usedSeats = (team) => 1 + team.members.length + team.invites.length;
async function describe(team, isOwner) {
    const people = await User_1.User.find({ _id: { $in: [team.ownerId, ...team.members] } }).select("name email");
    const person = (id) => {
        const u = people.find((p) => p.id === String(id));
        return { id: String(id), name: u?.name ?? "", email: u?.email ?? "" };
    };
    return {
        name: team.name,
        seats: team.seats,
        usedSeats: usedSeats(team),
        isOwner,
        owner: person(team.ownerId),
        members: team.members.map(person),
        // Only the owner sees who has been invited.
        invites: isOwner ? team.invites.map((i) => ({ id: String(i._id), email: i.email, expiresAt: i.expiresAt })) : [],
    };
}
/** Expired invitations give their seats back. */
const dropExpired = (teamId) => Team_1.Team.updateOne({ _id: teamId }, { $pull: { invites: { expiresAt: { $lte: new Date() } } } });
exports.teamRouter.get("/", async (req, res) => {
    const user = req.user;
    if ((0, entitlements_1.ownPlan)(user) === "team") {
        const team = await (0, team_1.ensureTeam)(user);
        await dropExpired(team._id);
        return void res.json({ team: await describe((await Team_1.Team.findById(team._id)), true) });
    }
    const team = user.teamId ? await Team_1.Team.findById(user.teamId) : null;
    res.json({ team: team && (await describe(team, false)) });
});
const inviteSchema = zod_1.z.object({ email: zod_1.z.string().trim().toLowerCase().pipe(zod_1.z.email().max(254)) });
exports.teamRouter.post("/invites", async (req, res) => {
    const { email } = inviteSchema.parse(req.body);
    const user = req.user;
    const team = await ownedTeam(user);
    await dropExpired(team._id);
    if (email === user.email)
        throw new errors_1.AppError(400, "You already hold a seat as the owner");
    if (await User_1.User.exists({ email, teamId: team._id }))
        throw new errors_1.AppError(409, "That person is already a member");
    const { token, tokenHash } = (0, tokens_1.createVerificationToken)();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);
    // Sending again replaces the earlier invitation instead of taking another seat.
    await Team_1.Team.updateOne({ _id: team._id }, { $pull: { invites: { email } } });
    // The seat check and the insert are one operation, so parallel invites cannot overfill the team.
    const added = await Team_1.Team.updateOne({
        _id: team._id,
        $expr: { $lt: [{ $add: [1, { $size: "$members" }, { $size: "$invites" }] }, "$seats"] },
    }, { $push: { invites: { email, tokenHash, expiresAt } } });
    if (!added.modifiedCount)
        throw (0, entitlements_1.planLimit)(`All ${team.seats} seats are taken.`);
    await (0, mailer_1.sendInviteEmail)(email, team.name, `${env_1.env.CLIENT_URL}/team/accept?token=${token}`);
    res.status(201).json({ team: await describe((await Team_1.Team.findById(team._id)), true) });
});
exports.teamRouter.delete("/invites/:id", async (req, res) => {
    const team = await ownedTeam(req.user);
    await Team_1.Team.updateOne({ _id: team._id }, { $pull: { invites: { _id: common_1.idParams.parse(req.params).id } } });
    res.status(204).end();
});
exports.teamRouter.post("/accept", async (req, res) => {
    const { token } = zod_1.z.object({ token: zod_1.z.string().min(1).max(200) }).parse(req.body);
    const user = req.user;
    const tokenHash = (0, tokens_1.hashToken)(token);
    const match = { invites: { $elemMatch: { tokenHash, email: user.email, expiresAt: { $gt: new Date() } } } };
    const team = await Team_1.Team.findOne(match);
    if (!team)
        throw new errors_1.AppError(400, `This invitation is invalid, expired, or was sent to another email address`);
    if (user.teamId || (await Team_1.Team.exists({ ownerId: user._id }))) {
        throw new errors_1.AppError(409, "You already belong to a team");
    }
    // The invitation's seat becomes the member's seat.
    const joined = await Team_1.Team.updateOne({ _id: team._id, ...match }, { $pull: { invites: { tokenHash } }, $addToSet: { members: user._id } });
    if (!joined.modifiedCount)
        throw new errors_1.AppError(400, "This invitation has already been used");
    await User_1.User.updateOne({ _id: user._id }, { teamId: team._id });
    res.json({ team: await describe((await Team_1.Team.findById(team._id)), false) });
});
/** The owner removes a member, or a member leaves. Their links stay theirs. */
exports.teamRouter.delete("/members/:id", async (req, res) => {
    const user = req.user;
    const { id } = common_1.idParams.parse(req.params);
    const team = await Team_1.Team.findOne(id === user.id ? { _id: user.teamId, members: user._id } : { ownerId: user._id, members: id });
    if (!team)
        throw new errors_1.AppError(404, "Member not found");
    await Team_1.Team.updateOne({ _id: team._id }, { $pull: { members: id } });
    await User_1.User.updateOne({ _id: id, teamId: team._id }, { $unset: { teamId: 1 } });
    res.status(204).end();
});
