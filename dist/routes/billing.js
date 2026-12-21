"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.billingRouter = exports.paddleWebhook = void 0;
const express_1 = require("express");
const zod_1 = require("zod");
const env_1 = require("../config/env");
const plans_1 = require("../config/plans");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const Collection_1 = require("../models/Collection");
const Link_1 = require("../models/Link");
const Subscription_1 = require("../models/Subscription");
const billing_1 = require("../services/billing");
const User_1 = require("../models/User");
const Team_1 = require("../models/Team");
const entitlements_1 = require("../services/entitlements");
const paddle_1 = require("../services/paddle");
const errors_1 = require("../utils/errors");
/**
 * Mounted with express.raw (before express.json): the signature covers the exact bytes Paddle sent.
 * Nothing here trusts the browser; a plan changes only because a verified event says so.
 */
const paddleWebhook = async (req, res) => {
    if (!env_1.env.PADDLE_WEBHOOK_SECRET)
        throw new errors_1.AppError(503, "Billing is not configured on this server");
    const signature = req.get("paddle-signature");
    if (!signature || !Buffer.isBuffer(req.body))
        throw new errors_1.AppError(400, "Invalid signature");
    let event;
    try {
        event = await (0, paddle_1.getPaddle)().webhooks.unmarshal(req.body.toString("utf8"), env_1.env.PADDLE_WEBHOOK_SECRET, signature);
    }
    catch {
        throw new errors_1.AppError(400, "Invalid signature");
    }
    const applied = await (0, billing_1.handleEvent)(event);
    res.json({ received: true, ...(!applied && { duplicate: true }) });
};
exports.paddleWebhook = paddleWebhook;
// null stands for "no limit", which JSON cannot otherwise express.
const cap = (n) => (n === Infinity ? null : n);
const publicPlan = (id) => {
    const p = plans_1.PLANS[id];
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
exports.billingRouter = (0, express_1.Router)();
exports.billingRouter.get("/plans", (_req, res) => {
    res.json({ plans: Object.keys(plans_1.PLANS).map(publicPlan) });
});
exports.billingRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
/** Price ids are not secret: the browser hands them to Paddle's checkout. */
const priceIds = () => ({
    pro: plans_1.PLANS.pro.priceId,
    team: plans_1.PLANS.team.priceId,
});
/** The current plan, subscription and how much of each cap is used. The browser polls this after a payment. */
exports.billingRouter.get("/me", async (req, res) => {
    const user = req.user;
    const staff = (0, User_1.isStaff)(user);
    const [planId, record, links, collections, team] = await Promise.all([
        (0, entitlements_1.planFor)(user),
        Subscription_1.Subscription.findOne({ userId: user._id }),
        Link_1.Link.countDocuments({ userId: user._id }),
        Collection_1.Collection.countDocuments({ userId: user._id, isDefault: false }),
        Team_1.Team.findOne({ ownerId: user._id }).select("_id"),
    ]);
    const subscription = record?.providerSubscriptionId
        ? {
            plan: record.plan,
            interval: record.interval,
            status: record.status,
            currentPeriodEnd: record.currentPeriodEnd,
            cancelAtPeriodEnd: record.cancelAtPeriodEnd,
            live: (0, Subscription_1.isLive)(record),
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
const planSchema = zod_1.z.object({ plan: zod_1.z.enum(["pro", "team"]), interval: zod_1.z.enum(["month", "year"]) });
// Staff already have every feature; none of these apply to them.
const notStaff = (req, _res, next) => (0, User_1.isStaff)(req.user) ? next(new errors_1.AppError(403, "Staff accounts have full access and no subscription.")) : next();
/** Opens the Paddle customer portal: payment method and invoices. */
exports.billingRouter.post("/portal", notStaff, async (req, res) => {
    res.json(await (0, billing_1.createPortal)(req.user));
});
exports.billingRouter.post("/change-plan", notStaff, async (req, res) => {
    const { plan, interval } = planSchema.parse(req.body);
    await (0, billing_1.changePlan)(req.user, plan, interval);
    res.json({ ok: true });
});
exports.billingRouter.post("/cancel", notStaff, async (req, res) => {
    await (0, billing_1.cancelSubscription)(req.user);
    res.json({ ok: true });
});
exports.billingRouter.post("/resume", notStaff, async (req, res) => {
    await (0, billing_1.resumeSubscription)(req.user);
    res.json({ ok: true });
});
