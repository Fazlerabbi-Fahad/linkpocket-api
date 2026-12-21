"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.aiFields = exports.longText = exports.platform = exports.MAX_TEXT_BYTES = void 0;
const shared_1 = require("@linkpocket/shared");
const zod_1 = require("zod");
const Link_1 = require("../models/Link");
const common_1 = require("./common");
exports.MAX_TEXT_BYTES = 20 * 1024;
exports.platform = zod_1.z.enum(shared_1.PLATFORMS);
/** Plain text of up to 20 KB, measured in bytes. */
exports.longText = zod_1.z
    .string()
    .max(exports.MAX_TEXT_BYTES, "Keep this under 20 KB")
    .refine((value) => Buffer.byteLength(value) <= exports.MAX_TEXT_BYTES, "Keep this under 20 KB");
exports.aiFields = zod_1.z.object({
    platform: exports.platform.optional(),
    purpose: zod_1.z.enum(Link_1.PURPOSES).optional(),
    workStatus: zod_1.z.enum(Link_1.WORK_STATUSES).optional(),
    summary: zod_1.z.string().trim().max(1000, "Summaries are limited to 1000 characters").optional(),
    content: exports.longText.optional(),
    sourceConversationId: common_1.objectId.nullable().optional(),
});
