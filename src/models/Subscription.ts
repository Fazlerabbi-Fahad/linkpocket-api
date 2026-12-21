import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "paused", "canceled", "incomplete"] as const;

const subscriptionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    // Set for team subscriptions, which the owner (userId) pays for.
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null },
    // Who bills this subscription. The fields below are provider-neutral.
    provider: { type: String, default: "paddle" },
    providerCustomerId: { type: String, default: null },
    providerSubscriptionId: { type: String, default: null },
    priceId: { type: String, default: null },
    plan: { type: String, enum: ["free", "pro", "team"], default: "free" },
    interval: { type: String, enum: ["month", "year", null], default: null },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: "incomplete" },
    currentPeriodEnd: { type: Date, default: null },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    // When the current run of failed payments began.
    pastDueSince: { type: Date, default: null },
    // When the provider event that last changed this row happened; older events are ignored.
    lastEventAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Unique only where set: a row can exist before the provider has told us the customer id.
subscriptionSchema.index(
  { providerCustomerId: 1 },
  { unique: true, partialFilterExpression: { providerCustomerId: { $type: "string" } } },
);
subscriptionSchema.index({ providerSubscriptionId: 1 });

export type SubscriptionDoc = HydratedDocument<InferSchemaType<typeof subscriptionSchema>>;
export const Subscription = model("Subscription", subscriptionSchema);

/** Statuses in which the provider still considers the subscription alive. */
export const isLive = (s: SubscriptionDoc) =>
  Boolean(s.providerSubscriptionId) && ["trialing", "active", "past_due"].includes(s.status);
