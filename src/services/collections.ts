import type { Types } from "mongoose";
import { Collection, DEFAULT_COLLECTION_NAME, type CollectionDoc } from "../models/Collection";

/** Returns the user's "Unsorted" collection, creating it the first time. */
export async function ensureUnsorted(userId: Types.ObjectId): Promise<CollectionDoc> {
  const filter = { userId, isDefault: true };
  try {
    return await Collection.findOneAndUpdate(
      filter,
      { $setOnInsert: { name: DEFAULT_COLLECTION_NAME, icon: "📥", color: "#64748b" } },
      { upsert: true, returnDocument: "after" },
    );
  } catch (err) {
    // Another request created it at the same moment.
    const existing = await Collection.findOne(filter);
    if (existing) return existing;
    throw err;
  }
}
