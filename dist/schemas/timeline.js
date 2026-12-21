"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.timelineSchema = void 0;
const zod_1 = require("zod");
const Link_1 = require("../models/Link");
const ai_1 = require("./ai");
/** "<milliseconds>_<id>" of the last entry already shown. */
const cursor = zod_1.z
    .string()
    .regex(/^\d{1,15}_[a-f0-9]{24}$/, "Invalid cursor")
    .transform((value) => {
    const [ms, id] = value.split("_");
    return { date: new Date(Number(ms)), id };
});
const instant = zod_1.z.iso.datetime({ offset: true, error: "Use a date and time like 2026-01-31T00:00:00Z" });
exports.timelineSchema = zod_1.z.object({
    cursor: cursor.optional(),
    limit: zod_1.z.coerce.number().int().min(1).max(100).default(30),
    kind: zod_1.z.enum([...Link_1.LINK_KINDS, "prompt"]).optional(),
    platform: ai_1.platform.optional(),
    // Both ends are included. The client sends the edges of days in the user's own time zone.
    from: instant.transform((v) => new Date(v)).optional(),
    to: instant.transform((v) => new Date(v)).optional(),
});
