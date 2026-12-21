"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extensionPromptsSchema = exports.extensionSaveSchema = exports.tokenNameSchema = void 0;
const zod_1 = require("zod");
const Link_1 = require("../models/Link");
const ai_1 = require("./ai");
const link_1 = require("./link");
const prompt_1 = require("./prompt");
exports.tokenNameSchema = zod_1.z.object({
    name: zod_1.z.string().trim().min(1, "Name is required").max(60, "Name is too long"),
});
exports.extensionSaveSchema = link_1.linkFields.pick({
    url: true,
    title: true,
    tags: true,
    collectionId: true,
    readLater: true,
}).extend({ note: link_1.linkFields.shape.notes, kind: zod_1.z.enum(Link_1.LINK_KINDS).default("link"), ai: ai_1.aiFields.optional() });
exports.extensionPromptsSchema = prompt_1.listPromptsSchema.pick({ q: true });
