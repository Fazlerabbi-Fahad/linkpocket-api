import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

export const DEFAULT_COLLECTION_NAME = "Unsorted";
export const COLLECTION_TYPES = ["folder", "project"] as const;
export const PROJECT_STATUSES = ["active", "paused", "done"] as const;

const collectionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, default: "", maxlength: 300 },
    // A project is a collection, so links, AI items and prompts are grouped one way only.
    type: { type: String, enum: COLLECTION_TYPES, default: "folder", required: true },
    projectStatus: { type: String, enum: PROJECT_STATUSES, default: "active" },
    color: { type: String, default: "#6366f1" },
    icon: { type: String, default: "📁", maxlength: 16 },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // Only one level of nesting: a parent never has a parent of its own.
    parentId: { type: Schema.Types.ObjectId, ref: "Collection", default: null },
    position: { type: Number, default: 0 },
    // Marks "Unsorted", which cannot be renamed, nested or deleted.
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true },
);

collectionSchema.index({ userId: 1, parentId: 1, position: 1 });
// At most one default collection per user, even with concurrent requests.
collectionSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

export type CollectionDoc = HydratedDocument<InferSchemaType<typeof collectionSchema>>;
export const Collection = model("Collection", collectionSchema);

export function toPublicCollection(c: CollectionDoc, linkCount = 0) {
  return {
    id: c.id as string,
    name: c.name,
    description: c.description,
    type: c.type,
    projectStatus: c.projectStatus,
    color: c.color,
    icon: c.icon,
    parentId: c.parentId ? String(c.parentId) : null,
    position: c.position,
    isDefault: c.isDefault,
    linkCount,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}
