import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { PLANS, type PlanId } from "../config/plans";
import { requireAuth } from "../middleware/auth";
import { requireDb } from "../middleware/requireDb";
import { Collection } from "../models/Collection";
import { Link } from "../models/Link";
import { Subscription, isLive } from "../models/Subscription";
import { cancelSubscription, changePlan, createPortal, handleEvent, resumeSubscription } from "../services/billing";
import { isStaff } from "../models/User";
import { Team } from "../models/Team";
import { planFor } from "../services/entitlements";
import { getPaddle } from "../services/paddle";
import { AppError } from "../utils/errors";

/**
 * Mounted with express.raw (before express.json): the signature covers the exact bytes Paddle sent.
 * Nothing here trusts the browser; a plan changes only because a verified event says so.
 */
export const paddleWebhook: RequestHandler = async (req, res) => {
  if (!env.PADDLE_WEBHOOK_SECRET) throw new AppError(503, "Billing is not configured on this server");
  const signature = req.get("paddle-signature");
  if (!signature || !Buffer.isBuffer(req.body)) throw new AppError(400, "Invalid signature");
  let event;
  try {
    event = await getPaddle().webhooks.unmarshal(req.body.toString("utf8"), env.PADDLE_WEBHOOK_SECRET, signature);
  } catch {
    throw new AppError(400, "Invalid signature");
  }
  const applied = await handleEvent(event);
  res.json({ received: true, ...(!applied && { duplicate: true }) });
};

// null stands for "no limit", which JSON cannot otherwise express.
const cap = (n: number) => (n === Infinity ? null : n);

const publicPlan = (id: PlanId) => {
  const p = PLANS[id];
  return {
    id,
    name: p.name,
    price: p.price,
    linkCap: cap(p.linkCap),
    promptCap: cap(p.promptCap),
    collectionCap: cap(p.collectionCap),
    importMaxMb: p.importMaxBytes / (1024 * 1024),
    seats: p.seats,
    features: p.features,
  };
};

export const billingRouter = Router();

billingRouter.get("/plans", (_req, res) => {
  res.json({ plans: (Object.keys(PLANS) as PlanId[]).map(publicPlan) });
});

billingRouter.use(requireDb, requireAuth);

/** Price ids are not secret: the browser hands them to Paddle's checkout. */
const priceIds = () => ({
  pro: PLANS.pro.priceId,
  team: PLANS.team.priceId,
});

/** The current plan, subscription and how much of each cap is used. The browser polls this after a payment. */
billingRouter.get("/me", async (req, res) => {
  const user = req.user!;
  const staff = isStaff(user);
  const [planId, record, links, collections, team] = await Promise.all([
    planFor(user),
    Subscription.findOne({ userId: user._id }),
    Link.countDocuments({ userId: user._id }),
    Collection.countDocuments({ userId: user._id, isDefault: false }),
    Team.findOne({ ownerId: user._id }).select("_id"),
  ]);
  const subscription = record?.providerSubscriptionId
    ? {
        plan: record.plan,
        interval: record.interval,
        status: record.status,
        currentPeriodEnd: record.currentPeriodEnd,
        cancelAtPeriodEnd: record.cancelAtPeriodEnd,
        live: isLive(record),
        provider: record.provider,
      }
    : null;

  res.json({
    plan: publicPlan(planId),
    subscription,
    hasBillingAccount: Boolean(record?.providerCustomerId),
    graceEndsAt: user.planGraceEndsAt ?? null,
    staff,
    viaTeam: !staff && planId === "team" && user.plan !== "team",
    usage: { links, collections },
    // What the checkout overlay needs. Staff never get it: they have no use for checkout.
    checkout: staff ? null : { userId: user.id, email: user.email, teamId: team?.id ?? null, prices: priceIds() },
  });
});

const planSchema = z.object({ plan: z.enum(["pro", "team"]), interval: z.enum(["month", "year"]) });

// Staff already have every feature; none of these apply to them.
const notStaff: RequestHandler = (req, _res, next) =>
  isStaff(req.user!) ? next(new AppError(403, "Staff accounts have full access and no subscription.")) : next();

/** Opens the Paddle customer portal: payment method and invoices. */
billingRouter.post("/portal", notStaff, async (req, res) => {
  res.json(await createPortal(req.user!));
});

billingRouter.post("/change-plan", notStaff, async (req, res) => {
  const { plan, interval } = planSchema.parse(req.body);
  await changePlan(req.user!, plan, interval);
  res.json({ ok: true });
});

billingRouter.post("/cancel", notStaff, async (req, res) => {
  await cancelSubscription(req.user!);
  res.json({ ok: true });
});

billingRouter.post("/resume", notStaff, async (req, res) => {
  await resumeSubscription(req.user!);
  res.json({ ok: true });
});
