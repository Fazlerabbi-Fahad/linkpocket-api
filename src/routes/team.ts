import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { Team, type TeamDoc } from "../models/Team";
import { User, type UserDoc } from "../models/User";
import { idParams } from "../schemas/common";
import { ownPlan, planLimit } from "../services/entitlements";
import { ensureTeam } from "../services/team";
import { AppError } from "../utils/errors";
import { sendInviteEmail } from "../utils/mailer";
import { createVerificationToken, hashToken } from "../utils/tokens";

export const teamRouter = Router();
teamRouter.use(requireDb, requireAuth);

async function ownedTeam(user: UserDoc): Promise<TeamDoc> {
  if (ownPlan(user) !== "team") throw planLimit("Managing a team needs the Team plan.");
  return ensureTeam(user);
}

const usedSeats = (team: TeamDoc) => 1 + team.members.length + team.invites.length;

async function describe(team: TeamDoc, isOwner: boolean) {
  const people = await User.find({ _id: { $in: [team.ownerId, ...team.members] } }).select("name email");
  const person = (id: unknown) => {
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
const dropExpired = (teamId: unknown) =>
  Team.updateOne({ _id: teamId }, { $pull: { invites: { expiresAt: { $lte: new Date() } } } });

teamRouter.get("/", async (req, res) => {
  const user = req.user!;
  if (ownPlan(user) === "team") {
    const team = await ensureTeam(user);
    await dropExpired(team._id);
    return void res.json({ team: await describe((await Team.findById(team._id))!, true) });
  }
  const team = user.teamId ? await Team.findById(user.teamId) : null;
  res.json({ team: team && (await describe(team, false)) });
});

const inviteSchema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) });

teamRouter.post("/invites", async (req, res) => {
  const { email } = inviteSchema.parse(req.body);
  const user = req.user!;
  const team = await ownedTeam(user);
  await dropExpired(team._id);

  if (email === user.email) throw new AppError(400, "You already hold a seat as the owner");
  if (await User.exists({ email, teamId: team._id })) throw new AppError(409, "That person is already a member");

  const { token, tokenHash } = createVerificationToken();
  const expiresAt = new Date(Date.now() + 7 * 86_400_000);
  // Sending again replaces the earlier invitation instead of taking another seat.
  await Team.updateOne({ _id: team._id }, { $pull: { invites: { email } } });
  // The seat check and the insert are one operation, so parallel invites cannot overfill the team.
  const added = await Team.updateOne(
    {
      _id: team._id,
      $expr: { $lt: [{ $add: [1, { $size: "$members" }, { $size: "$invites" }] }, "$seats"] },
    },
    { $push: { invites: { email, tokenHash, expiresAt } } },
  );
  if (!added.modifiedCount) throw planLimit(`All ${team.seats} seats are taken.`);

  await sendInviteEmail(email, team.name, `${env.CLIENT_URL}/team/accept?token=${token}`);
  res.status(201).json({ team: await describe((await Team.findById(team._id))!, true) });
});

teamRouter.delete("/invites/:id", async (req, res) => {
  const team = await ownedTeam(req.user!);
  await Team.updateOne({ _id: team._id }, { $pull: { invites: { _id: idParams.parse(req.params).id } } });
  res.status(204).end();
});

teamRouter.post("/accept", async (req, res) => {
  const { token } = z.object({ token: z.string().min(1).max(200) }).parse(req.body);
  const user = req.user!;
  const tokenHash = hashToken(token);
  const match = { invites: { $elemMatch: { tokenHash, email: user.email, expiresAt: { $gt: new Date() } } } };

  const team = await Team.findOne(match);
  if (!team) throw new AppError(400, `This invitation is invalid, expired, or was sent to another email address`);
  if (user.teamId || (await Team.exists({ ownerId: user._id }))) {
    throw new AppError(409, "You already belong to a team");
  }
  // The invitation's seat becomes the member's seat.
  const joined = await Team.updateOne(
    { _id: team._id, ...match },
    { $pull: { invites: { tokenHash } }, $addToSet: { members: user._id } },
  );
  if (!joined.modifiedCount) throw new AppError(400, "This invitation has already been used");
  await User.updateOne({ _id: user._id }, { teamId: team._id });
  res.json({ team: await describe((await Team.findById(team._id))!, false) });
});

/** The owner removes a member, or a member leaves. Their links stay theirs. */
teamRouter.delete("/members/:id", async (req, res) => {
  const user = req.user!;
  const { id } = idParams.parse(req.params);
  const team = await Team.findOne(id === user.id ? { _id: user.teamId, members: user._id } : { ownerId: user._id, members: id });
  if (!team) throw new AppError(404, "Member not found");
  await Team.updateOne({ _id: team._id }, { $pull: { members: id } });
  await User.updateOne({ _id: id, teamId: team._id }, { $unset: { teamId: 1 } });
  res.status(204).end();
});
