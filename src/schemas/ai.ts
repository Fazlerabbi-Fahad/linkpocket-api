import { PLATFORMS } from "@linkpocket/shared";
import { z } from "zod";
import { PURPOSES, WORK_STATUSES } from "../models/Link";
import { objectId } from "./common";

export const MAX_TEXT_BYTES = 20 * 1024;

export const platform = z.enum(PLATFORMS);
/** Plain text of up to 20 KB, measured in bytes. */
export const longText = z
  .string()
  .max(MAX_TEXT_BYTES, "Keep this under 20 KB")
  .refine((value) => Buffer.byteLength(value) <= MAX_TEXT_BYTES, "Keep this under 20 KB");

export const aiFields = z.object({
  platform: platform.optional(),
  purpose: z.enum(PURPOSES).optional(),
  workStatus: z.enum(WORK_STATUSES).optional(),
  summary: z.string().trim().max(1000, "Summaries are limited to 1000 characters").optional(),
  content: longText.optional(),
  sourceConversationId: objectId.nullable().optional(),
});
