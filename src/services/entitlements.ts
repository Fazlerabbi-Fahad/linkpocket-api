import { PLANS, type Feature, type PlanId } from "../config/plans";
import { Team } from "../models/Team";
import { User, isStaff, type UserDoc } from "../models/User";
import { AppError } from "../utils/errors";

type PlanFields = Pick<UserDoc, "plan" | "planGraceEndsAt">;

/** The user's own subscription, taking an expired grace period into account. */
export const ownPlan = (user: PlanFields): PlanId =>
  user.planGraceEndsAt && user.planGraceEndsAt.getTime() <= Date.now() ? "free" : user.plan;

/**
 * What the user can do: their own plan, or their team's while the owner still pays for it.
 * Staff need no subscription: they get the top plan, so every limit and feature check
 * (all of them go through this function) passes for them.
 */
export async function planFor(user: UserDoc): Promise<PlanId> {
  if (isStaff(user)) return "team";
  if (user.teamId) {
    const team = await Team.findById(user.teamId).select("ownerId");
    const owner = team && (await User.findById(team.ownerId));
    if (owner && ownPlan(owner) === "team") return "team";
  }
  return ownPlan(user);
}

/** A refusal the client answers with an upgrade prompt. */
export const planLimit = (message: string, status = 403) => new AppError(status, message, "plan_limit");

export async function assertFeature(user: UserDoc, feature: Feature) {
  if (PLANS[await planFor(user)].features[feature]) return;
  const label = { readLater: "Read later", fullTextSearch: "Full-text search", aiWorkspace: "The AI Workspace" }[feature];
  throw planLimit(`${label} is part of the Pro and Team plans.`);
}
