"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.migrate = migrate;
exports.migrateBilling = migrateBilling;
const Collection_1 = require("../models/Collection");
const Link_1 = require("../models/Link");
const Payment_1 = require("../models/Payment");
const Subscription_1 = require("../models/Subscription");
const User_1 = require("../models/User");
const mongoose_1 = __importDefault(require("mongoose"));
/** Brings data saved by earlier versions up to date. Safe to run on every start. */
async function migrate() {
    const old = { timestamps: false };
    await Link_1.Link.updateMany({ kind: { $exists: false } }, { kind: "link" }, old);
    // Accounts from before roles existed (or without one) are plain users.
    await User_1.User.updateMany({ role: { $exists: false } }, { role: "user" }, old);
    await Collection_1.Collection.updateMany({ type: { $exists: false } }, { type: "folder", projectStatus: "active" }, old);
    await migrateBilling();
    // Mongoose never changes an index that exists, and only one text index is allowed.
    await Link_1.Link.init().catch(() => { });
    for (const index of await Link_1.Link.collection.indexes()) {
        if (index.name === "userId_1_normalizedUrl_1" || index.name === "link_text")
            await Link_1.Link.collection.dropIndex(index.name);
    }
    await Link_1.Link.createIndexes();
}
/**
 * Stripe-specific billing fields become provider-neutral ones:
 *   stripeCustomerId -> providerCustomerId, stripeSubscriptionId -> providerSubscriptionId,
 *   Payment.stripeInvoiceId -> transactionId. Rows written before this get provider "stripe".
 * Safe to run on every start: with nothing left to rename it does nothing.
 */
async function migrateBilling() {
    const subs = Subscription_1.Subscription.collection;
    if (await subs.countDocuments({ $or: [{ stripeCustomerId: { $exists: true } }, { stripeSubscriptionId: { $exists: true } }] }, { limit: 1 })) {
        await subs.updateMany({ stripeCustomerId: { $exists: true } }, { $set: { provider: "stripe" } });
        await subs.updateMany({}, { $rename: { stripeCustomerId: "providerCustomerId", stripeSubscriptionId: "providerSubscriptionId" } });
    }
    await subs.updateMany({ provider: { $exists: false } }, { $set: { provider: "paddle" } });
    await subs.updateMany({ priceId: { $exists: false } }, { $set: { priceId: null } });
    const payments = Payment_1.Payment.collection;
    if (await payments.countDocuments({ stripeInvoiceId: { $exists: true } }, { limit: 1 })) {
        await payments.updateMany({ stripeInvoiceId: { $exists: true } }, { $set: { provider: "stripe" } });
        await payments.updateMany({}, { $rename: { stripeInvoiceId: "transactionId" } });
    }
    await payments.updateMany({ tax: { $exists: false } }, { $set: { tax: 0, status: "completed" } });
    // The old unique indexes are on the old field names; the models create the new ones.
    const oldIndexes = [[subs, ["stripeCustomerId_1", "stripeSubscriptionId_1"]], [payments, ["stripeInvoiceId_1"]]];
    for (const [collection, names] of oldIndexes) {
        for (const index of await collection.indexes()) {
            if (index.name && names.includes(index.name))
                await collection.dropIndex(index.name);
        }
    }
    await Promise.all([Subscription_1.Subscription.createIndexes(), Payment_1.Payment.createIndexes()]);
    // Stripe's processed-event log has no use any more.
    const stale = await mongoose_1.default.connection.db?.listCollections({ name: "stripeevents" }).toArray();
    if (stale?.length)
        await mongoose_1.default.connection.db?.dropCollection("stripeevents");
}
