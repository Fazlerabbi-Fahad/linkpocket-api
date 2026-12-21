"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleEvent = handleEvent;
exports.createPortal = createPortal;
exports.changePlan = changePlan;
exports.cancelSubscription = cancelSubscription;
exports.resumeSubscription = resumeSubscription;
const mongoose_1 = __importDefault(require("mongoose"));
const paddle_node_sdk_1 = require("@paddle/paddle-node-sdk");
const plans_1 = require("../config/plans");
const Payment_1 = require("../models/Payment");
const Subscription_1 = require("../models/Subscription");
const User_1 = require("../models/User");
const WebhookEvent_1 = require("../models/WebhookEvent");
const errors_1 = require("../utils/errors");
const team_1 = require("./team");
const paddle_1 = require("./paddle");
const DAY = 86_400_000;
const ENTITLED = ["trialing", "active", "past_due"];
/* ----------------------------- webhook: applying events ----------------------------- */
/** The user a checkout belongs to, from the customData the web app attached to it. */
async function userIdFromCustomData(customData) {
    const id = customData?.userId;
    if (typeof id !== "string" || !mongoose_1.default.isValidObjectId(id))
        return null;
    const user = await User_1.User.exists({ _id: id });
    return user ? user._id : null;
}
async function recordFor(subscriptionId, customData) {
    if (subscriptionId) {
        const bySubscription = await Subscription_1.Subscription.findOne({ providerSubscriptionId: subscriptionId });
        if (bySubscription)
            return bySubscription;
    }
    const userId = await userIdFromCustomData(customData);
    if (!userId)
        return null;
    // Not saved until the event is accepted, so a rejected one leaves nothing behind.
    return (await Subscription_1.Subscription.findOne({ userId })) ?? new Subscription_1.Subscription({ userId, provider: "paddle" });
}
const toStatus = (status) => 
// Anything else (a status added later): no paid access.
Subscription_1.SUBSCRIPTION_STATUSES.find((s) => s === status) ?? "canceled";
/** Writes the plan onto the user. Together with applySubscription, the only code that does. */
async function setUserPlan(record, plan, graceEndsAt) {
    const user = await User_1.User.findById(record.userId);
    if (!user)
        return;
    if (plan === "team")
        record.teamId = (await (0, team_1.ensureTeam)(user))._id;
    await record.save();
    await User_1.User.updateOne({ _id: user._id }, { plan, planGraceEndsAt: graceEndsAt });
}
const stale = (record, at) => Boolean(record.lastEventAt && at < record.lastEventAt);
/**
 * Applies a subscription.* event. The payload carries the whole subscription, so out-of-order
 * delivery is handled by ignoring any event older than the last one applied.
 */
async function applySubscription(sub, at) {
    const record = await recordFor(sub.id, sub.customData);
    if (!record) {
        console.warn(`[billing] subscription ${sub.id} has no userId in customData; ignored`);
        return;
    }
    // News about another subscription must not replace one that is still running.
    if (record.providerSubscriptionId && record.providerSubscriptionId !== sub.id && (0, Subscription_1.isLive)(record)) {
        console.warn(`[billing] subscription ${sub.id} ignored: ${record.userId} already has a live one`);
        return;
    }
    if (record.providerSubscriptionId === sub.id && stale(record, at))
        return;
    const priceId = sub.items[0]?.price?.id;
    const bought = priceId ? (0, plans_1.planForPrice)(priceId) : null;
    if (!priceId || !bought) {
        console.warn(`[billing] subscription ${sub.id} has a price that is not in plans.ts; ignored`);
        return;
    }
    const status = toStatus(sub.status);
    const running = ENTITLED.includes(status);
    const scheduledCancel = sub.scheduledChange?.action === "cancel";
    const periodEnd = sub.currentBillingPeriod
        ? new Date(sub.currentBillingPeriod.endsAt)
        : sub.scheduledChange
            ? new Date(sub.scheduledChange.effectiveAt)
            : record.providerSubscriptionId === sub.id
                ? record.currentPeriodEnd
                : null;
    const pastDueSince = status === "past_due" ? (record.pastDueSince ?? at) : null;
    // A cancelled subscription keeps its plan until the period that was paid for ends.
    const paidUntil = status === "canceled" && periodEnd && periodEnd.getTime() > Date.now() ? periodEnd : null;
    const hasAccess = running || paidUntil !== null;
    let graceEndsAt = null;
    if (pastDueSince)
        graceEndsAt = new Date(pastDueSince.getTime() + plans_1.PAST_DUE_GRACE_DAYS * DAY);
    else if (paidUntil)
        graceEndsAt = paidUntil;
    // Safety net if the final "canceled" event never arrives: access still ends a day after the period.
    else if (running && scheduledCancel && periodEnd)
        graceEndsAt = new Date(periodEnd.getTime() + DAY);
    record.set({
        provider: "paddle",
        providerCustomerId: sub.customerId,
        providerSubscriptionId: sub.id,
        priceId,
        plan: bought.plan,
        interval: bought.interval,
        status,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: scheduledCancel,
        pastDueSince,
        lastEventAt: at,
    });
    await setUserPlan(record, hasAccess ? bought.plan : "free", hasAccess ? graceEndsAt : null);
}
/** A failed charge starts the grace period, even if subscription.past_due is late. */
async function applyPaymentFailed(tx, at) {
    const record = tx.subscriptionId ? await Subscription_1.Subscription.findOne({ providerSubscriptionId: tx.subscriptionId }) : null;
    if (!record || !(0, Subscription_1.isLive)(record) || stale(record, at))
        return;
    const pastDueSince = record.pastDueSince ?? at;
    record.set({ status: "past_due", pastDueSince, lastEventAt: at });
    await setUserPlan(record, record.plan, new Date(pastDueSince.getTime() + plans_1.PAST_DUE_GRACE_DAYS * DAY));
}
/** Keeps one row per completed payment (for the admin figures). Safe to run twice. */
async function recordPayment(tx, at) {
    const totals = tx.details?.totals;
    if (!totals)
        return;
    const amount = Number(totals.grandTotal);
    if (!Number.isFinite(amount) || amount <= 0)
        return;
    const record = tx.subscriptionId ? await Subscription_1.Subscription.findOne({ providerSubscriptionId: tx.subscriptionId }) : null;
    const userId = record?.userId ?? (await userIdFromCustomData(tx.customData));
    if (!userId) {
        console.warn(`[billing] transaction ${tx.id} has no known user; payment not recorded`);
        return;
    }
    await Payment_1.Payment.updateOne({ transactionId: tx.id }, {
        $setOnInsert: {
            userId,
            provider: "paddle",
            amount,
            currency: totals.currencyCode ?? tx.currencyCode,
            tax: Math.min(amount, Number(totals.grandTotalTax) || 0),
            status: "completed",
            paidAt: new Date(tx.billedAt ?? at),
        },
    }, { upsert: true });
}
// Events about one subscription are applied one at a time (single server process).
const queues = new Map();
function inOrder(key, work) {
    const next = (queues.get(key) ?? Promise.resolve()).catch(() => { }).then(work);
    queues.set(key, next);
    return next.finally(() => queues.get(key) === next && queues.delete(key));
}
const STALE_CLAIM_MS = 5 * 60_000;
async function dispatch(event) {
    const at = new Date(event.occurredAt);
    switch (event.eventType) {
        case "subscription.created":
        case "subscription.activated":
        case "subscription.updated":
        case "subscription.canceled":
        case "subscription.past_due":
        case "subscription.paused":
        case "subscription.resumed":
        case "subscription.trialing":
            return inOrder(event.data.id, () => applySubscription(event.data, at));
        case "transaction.completed": {
            const tx = event.data;
            return inOrder(tx.subscriptionId ?? tx.id, () => recordPayment(tx, at));
        }
        case "transaction.payment_failed": {
            const tx = event.data;
            return inOrder(tx.subscriptionId ?? tx.id, () => applyPaymentFailed(tx, at));
        }
        default:
            return; // Events we did not ask for are acknowledged and ignored.
    }
}
/** Applies a verified event once. Returns false for one that was already applied. */
async function handleEvent(event) {
    try {
        await WebhookEvent_1.WebhookEvent.create({ _id: event.eventId, type: event.eventType, claimedAt: new Date() });
    }
    catch (err) {
        if (err.code !== 11000)
            throw err;
        // Take over only if an earlier attempt died without finishing.
        const taken = await WebhookEvent_1.WebhookEvent.findOneAndUpdate({ _id: event.eventId, processedAt: null, claimedAt: { $lt: new Date(Date.now() - STALE_CLAIM_MS) } }, { claimedAt: new Date() });
        if (!taken) {
            if (await WebhookEvent_1.WebhookEvent.exists({ _id: event.eventId, processedAt: { $ne: null } }))
                return false;
            // Still in progress: an error status makes Paddle retry later.
            throw new errors_1.AppError(409, "This event is still being processed");
        }
    }
    try {
        await dispatch(event);
        await WebhookEvent_1.WebhookEvent.updateOne({ _id: event.eventId }, { processedAt: new Date() });
        return true;
    }
    catch (err) {
        // Released, so that Paddle's retry is processed.
        await WebhookEvent_1.WebhookEvent.deleteOne({ _id: event.eventId });
        throw err;
    }
}
/* --------------------------- managing a subscription --------------------------- */
/** Paddle API failures become a readable 502 instead of a crash. */
async function paddle(call) {
    try {
        return await call();
    }
    catch (err) {
        if (err instanceof errors_1.AppError)
            throw err;
        if (err instanceof paddle_node_sdk_1.ApiError)
            throw new errors_1.AppError(502, `Paddle: ${err.detail || err.code}`);
        throw err;
    }
}
async function liveRecord(user) {
    const record = await Subscription_1.Subscription.findOne({ userId: user._id });
    if (!record || !(0, Subscription_1.isLive)(record) || record.provider !== "paddle")
        throw new errors_1.AppError(404, "You have no active subscription.");
    return record;
}
/** Billing portal: update the payment method, see invoices. Returns links valid for a short time. */
async function createPortal(user) {
    const record = await Subscription_1.Subscription.findOne({ userId: user._id });
    if (!record?.providerCustomerId || record.provider !== "paddle") {
        throw new errors_1.AppError(404, "There is no billing account yet. Choose a plan first.");
    }
    const session = await paddle(() => (0, paddle_1.getPaddle)().customerPortalSessions.create(record.providerCustomerId, record.providerSubscriptionId ? [record.providerSubscriptionId] : []));
    const forSubscription = session.urls.subscriptions[0];
    return {
        url: session.urls.general.overview,
        updatePaymentMethodUrl: forSubscription?.updateSubscriptionPaymentMethod ?? null,
    };
}
/** Switches the price, charging or crediting the difference for the rest of the period. */
async function changePlan(user, plan, interval) {
    const record = await liveRecord(user);
    const priceId = plans_1.PLANS[plan].priceId[interval];
    if (!priceId)
        throw new errors_1.AppError(503, "This plan has no Paddle price configured");
    if (record.priceId === priceId)
        throw new errors_1.AppError(409, "You are already on this plan.");
    if (record.cancelAtPeriodEnd)
        throw new errors_1.AppError(409, "Your subscription ends at the period end. Resume it before changing plan.");
    if (record.status === "past_due")
        throw new errors_1.AppError(409, "Update your payment method before changing plan.");
    await paddle(() => (0, paddle_1.getPaddle)().subscriptions.update(record.providerSubscriptionId, {
        items: [{ priceId, quantity: 1 }],
        prorationBillingMode: "prorated_immediately",
    }));
}
/** Stops renewal; paid access continues to the end of the period. */
async function cancelSubscription(user) {
    const record = await liveRecord(user);
    if (record.cancelAtPeriodEnd)
        throw new errors_1.AppError(409, "Your subscription is already set to end.");
    await paddle(() => (0, paddle_1.getPaddle)().subscriptions.cancel(record.providerSubscriptionId, { effectiveFrom: "next_billing_period" }));
}
/** Undoes a scheduled cancellation. */
async function resumeSubscription(user) {
    const record = await liveRecord(user);
    if (!record.cancelAtPeriodEnd)
        throw new errors_1.AppError(409, "Your subscription is not set to end.");
    await paddle(() => (0, paddle_1.getPaddle)().subscriptions.update(record.providerSubscriptionId, { scheduledChange: null }));
}
