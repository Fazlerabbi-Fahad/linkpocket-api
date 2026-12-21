"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateCollectionSchema = exports.createCollectionSchema = void 0;
const zod_1 = require("zod");
const Collection_1 = require("../models/Collection");
const common_1 = require("./common");
const fields = {
    name: zod_1.z.string().trim().min(1, "Name is required").max(60, "Name is too long"),
    description: zod_1.z.string().trim().max(300, "Description is too long"),
    color: zod_1.z.string().regex(/^#[0-9a-f]{6}$/i, "Use a colour like #6366f1"),
    icon: zod_1.z.string().trim().min(1).max(16, "Use a single emoji"),
    parentId: common_1.objectId.nullable(),
    position: zod_1.z.number().int().min(0).max(1_000_000),
    type: zod_1.z.enum(Collection_1.COLLECTION_TYPES),
    projectStatus: zod_1.z.enum(Collection_1.PROJECT_STATUSES),
};
exports.createCollectionSchema = zod_1.z.object(fields).partial().extend({ name: fields.name });
exports.updateCollectionSchema = zod_1.z
    .object(fields)
    .partial()
    .refine(common_1.hasSomething, "Nothing to update");
