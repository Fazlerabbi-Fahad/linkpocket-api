import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";
import { FORMATS } from "../services/import/parse";

export const IMPORT_STATUSES = ["pending", "running", "done", "failed", "cancelled"] as const;

const count = { type: Number, default: 0 };

const importJobSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    source: { type: String, enum: FORMATS, required: true },
    fileName: { type: String, default: "" },
    status: { type: String, enum: IMPORT_STATUSES, default: "pending" },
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
  },
  { timestamps: true },
);

importJobSchema.index({ userId: 1, createdAt: -1 });
importJobSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { active: true } });

export type ImportJobDoc = HydratedDocument<InferSchemaType<typeof importJobSchema>>;
export const ImportJob = model("ImportJob", importJobSchema);

export function toPublicImport(j: ImportJobDoc) {
  const t = j.totals!;
  return {
    id: j.id as string,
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
