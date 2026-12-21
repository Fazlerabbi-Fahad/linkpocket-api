import { PLATFORMS, PURPOSES, WORK_STATUSES } from "@linkpocket/shared";
import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

export const LINK_STATUSES = ["unread", "read", "archived"] as const;
export const LINK_KINDS = ["link", "ai_conversation", "ai_output"] as const;
export { PURPOSES, WORK_STATUSES };
/** Kinds saved once per address. One conversation can have many outputs, so those are left out. */
export const SAVED_KINDS = ["link", "ai_conversation"] as const;
export const savedKinds = () => ({ $in: [...SAVED_KINDS] });

const aiSchema = new Schema(
  {
    platform: { type: String, enum: PLATFORMS, default: "other" },
    purpose: { type: String, enum: PURPOSES, default: "other" },
    workStatus: { type: String, enum: WORK_STATUSES, default: "open" },
    summary: { type: String, default: "", maxlength: 1000 },
    // Outputs only: plain text the user pasted. Never fetched from the platform.
    content: { type: String, default: "" },
    sourceConversationId: { type: Schema.Types.ObjectId, ref: "Link" },
  },
  { _id: false },
);

const linkSchema = new Schema(
  {
    kind: { type: String, enum: LINK_KINDS, default: "link", required: true },
    ai: { type: aiSchema, default: undefined },
    url: { type: String, required: true },
    normalizedUrl: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, default: "" },
    faviconUrl: { type: String, default: "" },
    previewImage: { type: String, default: "" },
    notes: { type: String, default: "" },
    tags: { type: [String], default: [] },
    collectionId: { type: Schema.Types.ObjectId, ref: "Collection", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    isFavorite: { type: Boolean, default: false },
    status: { type: String, enum: LINK_STATUSES, default: "unread" },
    readLater: { type: Boolean, default: false },
    readProgress: { type: Number, default: 0, min: 0, max: 100 },
    lastReadAt: { type: Date, default: null },
    source: { type: String, enum: ["web", "import", "extension"], default: "web" },
    // Set on imported links until their page preview has been fetched.
    metadataPending: { type: Boolean },
  },
  { timestamps: true },
);

linkSchema.index({ userId: 1, collectionId: 1 });
// The names differ from the first versions, which services/migrate.ts removes.
linkSchema.index(
  { userId: 1, normalizedUrl: 1 },
  { name: "link_saved_url", unique: true, partialFilterExpression: { kind: { $in: [...SAVED_KINDS] } } },
);
linkSchema.index({ userId: 1, createdAt: -1 });
linkSchema.index({ userId: 1, tags: 1 });
linkSchema.index({ userId: 1, readLater: 1, status: 1 });
linkSchema.index({ metadataPending: 1 }, { partialFilterExpression: { metadataPending: true } });
// The userId prefix means a text search only ever reads one user's entries.
linkSchema.index(
  { userId: 1, title: "text", tags: "text", description: "text", notes: "text", url: "text", "ai.summary": "text", "ai.content": "text" },
  { name: "link_search", weights: { title: 10, tags: 6, description: 3, notes: 3, url: 2, "ai.summary": 3, "ai.content": 1 } },
);

export type LinkDoc = HydratedDocument<InferSchemaType<typeof linkSchema>>;
export const Link = model("Link", linkSchema);

export function toPublicLink(l: LinkDoc) {
  return {
    id: l.id as string,
    kind: l.kind,
    ai: l.ai
      ? {
          platform: l.ai.platform,
          purpose: l.ai.purpose,
          workStatus: l.ai.workStatus,
          summary: l.ai.summary,
          content: l.ai.content,
          sourceConversationId: l.ai.sourceConversationId ? String(l.ai.sourceConversationId) : null,
        }
      : null,
    url: l.url,
    title: l.title,
    description: l.description,
    faviconUrl: l.faviconUrl,
    previewImage: l.previewImage,
    notes: l.notes,
    tags: l.tags,
    collectionId: String(l.collectionId),
    isFavorite: l.isFavorite,
    status: l.status,
    readLater: l.readLater,
    readProgress: l.readProgress,
    lastReadAt: l.lastReadAt,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
  };
}
