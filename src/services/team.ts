import { PLANS } from "../config/plans";
import { Team, type TeamDoc } from "../models/Team";
import type { UserDoc } from "../models/User";

/** The team a Team subscriber owns, created the first time. */
export async function ensureTeam(owner: UserDoc): Promise<TeamDoc> {
  return Team.findOneAndUpdate(
    { ownerId: owner._id },
    { $setOnInsert: { name: `${owner.name}'s team`.slice(0, 100), seats: PLANS.team.seats } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  );
}
