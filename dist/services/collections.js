"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureUnsorted = ensureUnsorted;
const Collection_1 = require("../models/Collection");
/** Returns the user's "Unsorted" collection, creating it the first time. */
async function ensureUnsorted(userId) {
    const filter = { userId, isDefault: true };
    try {
        return await Collection_1.Collection.findOneAndUpdate(filter, { $setOnInsert: { name: Collection_1.DEFAULT_COLLECTION_NAME, icon: "📥", color: "#64748b" } }, { upsert: true, returnDocument: "after" });
    }
    catch (err) {
        // Another request created it at the same moment.
        const existing = await Collection_1.Collection.findOne(filter);
        if (existing)
            return existing;
        throw err;
    }
}
