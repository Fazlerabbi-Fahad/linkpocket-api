"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Collection = exports.PROJECT_STATUSES = exports.COLLECTION_TYPES = exports.DEFAULT_COLLECTION_NAME = void 0;
exports.toPublicCollection = toPublicCollection;
const mongoose_1 = require("mongoose");
exports.DEFAULT_COLLECTION_NAME = "Unsorted";
exports.COLLECTION_TYPES = ["folder", "project"];
exports.PROJECT_STATUSES = ["active", "paused", "done"];
const collectionSchema = new mongoose_1.Schema({
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, default: "", maxlength: 300 },
    // A project is a collection, so links, AI items and prompts are grouped one way only.
    type: { type: String, enum: exports.COLLECTION_TYPES, default: "folder", required: true },
    projectStatus: { type: String, enum: exports.PROJECT_STATUSES, default: "active" },
    color: { type: String, default: "#6366f1" },
    icon: { type: String, default: "📁", maxlength: 16 },
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true },
    // Only one level of nesting: a parent never has a parent of its own.
    parentId: { type: mongoose_1.Schema.Types.ObjectId, ref: "Collection", default: null },
    position: { type: Number, default: 0 },
    // Marks "Unsorted", which cannot be renamed, nested or deleted.
    isDefault: { type: Boolean, default: false },
}, { timestamps: true });
collectionSchema.index({ userId: 1, parentId: 1, position: 1 });
// At most one default collection per user, even with concurrent requests.
collectionSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });
exports.Collection = (0, mongoose_1.model)("Collection", collectionSchema);
function toPublicCollection(c, linkCount = 0) {
    return {
        id: c.id,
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
