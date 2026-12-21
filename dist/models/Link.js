"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Link = exports.savedKinds = exports.SAVED_KINDS = exports.WORK_STATUSES = exports.PURPOSES = exports.LINK_KINDS = exports.LINK_STATUSES = void 0;
exports.toPublicLink = toPublicLink;
const shared_1 = require("@linkpocket/shared");
Object.defineProperty(exports, "PURPOSES", { enumerable: true, get: function () { return shared_1.PURPOSES; } });
Object.defineProperty(exports, "WORK_STATUSES", { enumerable: true, get: function () { return shared_1.WORK_STATUSES; } });
const mongoose_1 = require("mongoose");
exports.LINK_STATUSES = ["unread", "read", "archived"];
exports.LINK_KINDS = ["link", "ai_conversation", "ai_output"];
/** Kinds saved once per address. One conversation can have many outputs, so those are left out. */
exports.SAVED_KINDS = ["link", "ai_conversation"];
const savedKinds = () => ({ $in: [...exports.SAVED_KINDS] });
exports.savedKinds = savedKinds;
const aiSchema = new mongoose_1.Schema({
    platform: { type: String, enum: shared_1.PLATFORMS, default: "other" },
    purpose: { type: String, enum: shared_1.PURPOSES, default: "other" },
    workStatus: { type: String, enum: shared_1.WORK_STATUSES, default: "open" },
    summary: { type: String, default: "", maxlength: 1000 },
    // Outputs only: plain text the user pasted. Never fetched from the platform.
    content: { type: String, default: "" },
    sourceConversationId: { type: mongoose_1.Schema.Types.ObjectId, ref: "Link" },
}, { _id: false });
const linkSchema = new mongoose_1.Schema({
    kind: { type: String, enum: exports.LINK_KINDS, default: "link", required: true },
    ai: { type: aiSchema, default: undefined },
    url: { type: String, required: true },
    normalizedUrl: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, default: "" },
    faviconUrl: { type: String, default: "" },
    previewImage: { type: String, default: "" },
    notes: { type: String, default: "" },
    tags: { type: [String], default: [] },
    collectionId: { type: mongoose_1.Schema.Types.ObjectId, ref: "Collection", required: true },
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true },
    isFavorite: { type: Boolean, default: false },
    status: { type: String, enum: exports.LINK_STATUSES, default: "unread" },
    readLater: { type: Boolean, default: false },
    readProgress: { type: Number, default: 0, min: 0, max: 100 },
    lastReadAt: { type: Date, default: null },
    source: { type: String, enum: ["web", "import", "extension"], default: "web" },
    // Set on imported links until their page preview has been fetched.
    metadataPending: { type: Boolean },
}, { timestamps: true });
linkSchema.index({ userId: 1, collectionId: 1 });
// The names differ from the first versions, which services/migrate.ts removes.
linkSchema.index({ userId: 1, normalizedUrl: 1 }, { name: "link_saved_url", unique: true, partialFilterExpression: { kind: { $in: [...exports.SAVED_KINDS] } } });
linkSchema.index({ userId: 1, createdAt: -1 });
linkSchema.index({ userId: 1, tags: 1 });
linkSchema.index({ userId: 1, readLater: 1, status: 1 });
linkSchema.index({ metadataPending: 1 }, { partialFilterExpression: { metadataPending: true } });
// The userId prefix means a text search only ever reads one user's entries.
linkSchema.index({ userId: 1, title: "text", tags: "text", description: "text", notes: "text", url: "text", "ai.summary": "text", "ai.content": "text" }, { name: "link_search", weights: { title: 10, tags: 6, description: 3, notes: 3, url: 2, "ai.summary": 3, "ai.content": 1 } });
exports.Link = (0, mongoose_1.model)("Link", linkSchema);
function toPublicLink(l) {
    return {
        id: l.id,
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
