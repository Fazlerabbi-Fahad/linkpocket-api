"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ImportJob = exports.IMPORT_STATUSES = void 0;
exports.toPublicImport = toPublicImport;
const mongoose_1 = require("mongoose");
const parse_1 = require("../services/import/parse");
exports.IMPORT_STATUSES = ["pending", "running", "done", "failed", "cancelled"];
const count = { type: Number, default: 0 };
const importJobSchema = new mongoose_1.Schema({
    userId: { type: mongoose_1.Schema.Types.ObjectId, ref: "User", required: true },
    source: { type: String, enum: parse_1.FORMATS, required: true },
    fileName: { type: String, default: "" },
    status: { type: String, enum: exports.IMPORT_STATUSES, default: "pending" },
    // Set while pending or running, so that a user has one import at a time.
    active: { type: Boolean, default: true },
    totals: {
        found: count,
        processed: count,
        imported: count,
        duplicates: count,
        invalid: count,
        overLimit: count,
        prompts: count,
    },
    // The first 100 problems.
    importErrors: { type: [{ _id: false, row: Number, url: String, reason: String }], default: [] },
    finishedAt: { type: Date, default: null },
}, { timestamps: true });
importJobSchema.index({ userId: 1, createdAt: -1 });
importJobSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { active: true } });
exports.ImportJob = (0, mongoose_1.model)("ImportJob", importJobSchema);
function toPublicImport(j) {
    const t = j.totals;
    return {
        id: j.id,
        source: j.source,
        fileName: j.fileName,
        status: j.status,
        totals: {
            found: t.found,
            processed: t.processed,
            imported: t.imported,
            duplicates: t.duplicates,
            invalid: t.invalid,
            overLimit: t.overLimit,
            prompts: t.prompts,
        },
        errors: j.importErrors.map((e) => ({ row: e.row, url: e.url, reason: e.reason })),
        createdAt: j.createdAt,
        finishedAt: j.finishedAt,
    };
}
