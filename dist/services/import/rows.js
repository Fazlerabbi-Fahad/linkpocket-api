"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.rowKey = void 0;
exports.validateRows = validateRows;
exports.countCollections = countCollections;
const zod_1 = require("zod");
const Link_1 = require("../../models/Link");
const ai_1 = require("../../schemas/ai");
const tag_1 = require("../../schemas/tag");
const url_1 = require("../../utils/url");
const parse_1 = require("./parse");
const text = (max) => zod_1.z
    .string()
    .default("")
    .transform((value) => value.trim().slice(0, max).trim());
/** Accepts seconds, milliseconds, microseconds or a date string. Implausible dates are ignored. */
function toDate(value) {
    const number = /^\d+$/.test(value) ? Number(value) : NaN;
    const ms = Number.isNaN(number)
        ? Date.parse(value)
        : number > 1e14
            ? number / 1000
            : number > 1e11
                ? number
                : number * 1000;
    return ms > Date.UTC(1990, 0, 1) && ms <= Date.now() + 86_400_000 ? new Date(ms) : undefined;
}
const url = zod_1.z
    .string()
    .trim()
    .min(1, "No URL")
    .max(2048, "URL is too long")
    .transform((value, ctx) => {
    // Without a scheme, only something that clearly looks like a web address is accepted.
    const acceptable = /^https?:\/\//i.test(value) || /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(value);
    const parsed = acceptable ? (0, url_1.parseWebUrl)(value) : null;
    if (!parsed) {
        ctx.addIssue({ code: "custom", message: "Not a valid http or https URL" });
        return zod_1.z.NEVER;
    }
    return { href: parsed.href, normalized: (0, url_1.normalizeUrl)(parsed.href) };
});
const rowSchema = zod_1.z.object({
    url,
    kind: zod_1.z.enum(Link_1.LINK_KINDS).catch("link"),
    ai: ai_1.aiFields.extend({ sourceConversationId: zod_1.z.string().max(100).optional() }).optional(),
    exportId: zod_1.z.string().max(100).optional().catch(undefined),
    title: text(300),
    notes: text(5000),
    description: text(1000),
    // A bad tag is dropped rather than losing the link.
    tags: zod_1.z
        .array(zod_1.z.string())
        .default([])
        .transform((tags) => [...new Set(tags.flatMap((t) => tag_1.tag.safeParse(t).data ?? []))].slice(0, tag_1.MAX_TAGS_PER_LINK)),
    // One level of nesting: anything deeper joins the second level.
    folder: zod_1.z
        .array(zod_1.z.string())
        .default([])
        .transform((parts) => {
        const names = parts.map((p) => p.trim().slice(0, 60).trim()).filter(Boolean).slice(0, 2);
        return names[0]?.toLowerCase() === "unsorted" ? [] : names;
    }),
    addedAt: zod_1.z.string().default("").transform(toDate),
    status: zod_1.z.enum(["unread", "read", "archived"]).catch("unread"),
    favorite: zod_1.z
        .string()
        .default("")
        .transform((v) => v.toLowerCase() === "true"),
    cover: zod_1.z
        .string()
        .default("")
        .transform((v) => (/^https?:\/\//i.test(v) && v.length <= 2048 ? v : "")),
});
const MAX_ERRORS = 100;
/** What makes two entries the same. Outputs share their conversation's address, so their text counts. */
const rowKey = (row) => row.kind === "ai_output" ? JSON.stringify([row.url.normalized, row.title, row.ai?.content ?? ""]) : row.url.normalized;
exports.rowKey = rowKey;
/** Validates every row and removes repeats within the file. */
async function validateRows(raw) {
    const rows = [];
    const errors = [];
    const seen = new Set();
    let invalid = 0;
    let duplicates = 0;
    for (const [index, entry] of raw.entries()) {
        if (index % 500 === 499)
            await (0, parse_1.yieldToServer)();
        const result = rowSchema.safeParse(entry);
        if (!result.success) {
            invalid++;
            if (errors.length < MAX_ERRORS) {
                const reason = result.error.issues[0].message;
                errors.push({ row: index + 1, url: String(entry.url ?? "").slice(0, 200), reason });
            }
        }
        else if (seen.has((0, exports.rowKey)(result.data))) {
            duplicates++;
        }
        else {
            seen.add((0, exports.rowKey)(result.data));
            rows.push(result.data);
        }
    }
    return { rows, errors, invalid, duplicates };
}
function countCollections(rows) {
    const names = new Set();
    for (const { folder } of rows) {
        folder.forEach((_, i) => names.add(folder.slice(0, i + 1).join("\n").toLowerCase()));
    }
    return names.size;
}
