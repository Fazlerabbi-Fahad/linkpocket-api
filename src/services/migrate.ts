import { Collection } from "../models/Collection";
import { Link } from "../models/Link";
import { Payment } from "../models/Payment";
import { Subscription } from "../models/Subscription";
import { User } from "../models/User";
import mongoose from "mongoose";

/** Brings data saved by earlier versions up to date. Safe to run on every start. */
export async function migrate() {
  const old = { timestamps: false };
  await Link.updateMany({ kind: { $exists: false } }, { kind: "link" }, old);
  // Accounts from before roles existed (or without one) are plain users.
  await User.updateMany({ role: { $exists: false } }, { role: "user" }, old);
  await Collection.updateMany({ type: { $exists: false } }, { type: "folder", projectStatus: "active" }, old);

  await migrateBilling();

  // Mongoose never changes an index that exists, and only one text index is allowed.
  await Link.init().catch(() => {});
  for (const index of await Link.collection.indexes()) {
    if (index.name === "userId_1_normalizedUrl_1" || index.name === "link_text") await Link.collection.dropIndex(index.name);
  }
  await Link.createIndexes();
}

/**
 * Stripe-specific billing fields become provider-neutral ones:
 *   stripeCustomerId -> providerCustomerId, stripeSubscriptionId -> providerSubscriptionId,
 *   Payment.stripeInvoiceId -> transactionId. Rows written before this get provider "stripe".
 * Safe to run on every start: with nothing left to rename it does nothing.
 */
export async function migrateBilling() {
  const subs = Subscription.collection;
  if (await subs.countDocuments({ $or: [{ stripeCustomerId: { $exists: true } }, { stripeSubscriptionId: { $exists: true } }] }, { limit: 1 })) {
    await subs.updateMany({ stripeCustomerId: { $exists: true } }, { $set: { provider: "stripe" } });
    await subs.updateMany({}, { $rename: { stripeCustomerId: "providerCustomerId", stripeSubscriptionId: "providerSubscriptionId" } });
  }
  await subs.updateMany({ provider: { $exists: false } }, { $set: { provider: "paddle" } });
  await subs.updateMany({ priceId: { $exists: false } }, { $set: { priceId: null } });

  const payments = Payment.collection;
  if (await payments.countDocuments({ stripeInvoiceId: { $exists: true } }, { limit: 1 })) {
    await payments.updateMany({ stripeInvoiceId: { $exists: true } }, { $set: { provider: "stripe" } });
    await payments.updateMany({}, { $rename: { stripeInvoiceId: "transactionId" } });
  }
  await payments.updateMany({ tax: { $exists: false } }, { $set: { tax: 0, status: "completed" } });

  // The old unique indexes are on the old field names; the models create the new ones.
  const oldIndexes: [typeof subs | typeof payments, string[]][] = [[subs, ["stripeCustomerId_1", "stripeSubscriptionId_1"]], [payments, ["stripeInvoiceId_1"]]];
  for (const [collection, names] of oldIndexes) {
    for (const index of await collection.indexes()) {
      if (index.name && names.includes(index.name)) await collection.dropIndex(index.name);
    }
  }
  await Promise.all([Subscription.createIndexes(), Payment.createIndexes()]);

  // Stripe's processed-event log has no use any more.
  const stale = await mongoose.connection.db?.listCollections({ name: "stripeevents" }).toArray();
  if (stale?.length) await mongoose.connection.db?.dropCollection("stripeevents");
}
