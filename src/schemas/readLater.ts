import { z } from "zod";
import { listLinksSchema } from "./link";

export const progressSchema = z.object({ progress: z.number().int().min(0).max(100) });

export const queueSchema = listLinksSchema.pick({ page: true, limit: true }).extend({
  sort: z.enum(["added", "time"]).default("added"),
  // Newest first by date, shortest first by reading time, unless asked otherwise.
  order: z.enum(["asc", "desc"]).optional(),
});
