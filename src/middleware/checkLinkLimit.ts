import type { RequestHandler } from "express";
import { PLANS, type PlanId } from "../config/plans";
import { Link } from "../models/Link";
import type { UserDoc } from "../models/User";
import { planFor, planLimit } from "../services/entitlements";

export const limitReached = (plan: PlanId) =>
  planLimit(`Your ${PLANS[plan].name} plan is limited to ${PLANS[plan].linkCap} links. Upgrade or delete some to save more.`);

/** The plan if saving "extra" more links would pass its cap, otherwise null. */
export async function overLinkCap(user: UserDoc, extra = 0): Promise<PlanId | null> {
  const plan = await planFor(user);
  const cap = PLANS[plan].linkCap;
  if (cap === Infinity) return null;
  return (await Link.countDocuments({ userId: user._id })) + extra > cap ? plan : null;
}

/** Use after requireAuth on routes that save a new link. */
export const checkLinkLimit: RequestHandler = async (req, _res, next) => {
  const plan = await overLinkCap(req.user!, 1);
  if (plan) throw limitReached(plan);
  next();
};
