import { z } from "zod";
import { LINK_KINDS } from "../models/Link";
import { aiFields } from "./ai";
import { linkFields } from "./link";
import { listPromptsSchema } from "./prompt";

export const tokenNameSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60, "Name is too long"),
});

export const extensionSaveSchema = linkFields.pick({
  url: true,
  title: true,
  tags: true,
  collectionId: true,
  readLater: true,
}).extend({ note: linkFields.shape.notes, kind: z.enum(LINK_KINDS).default("link"), ai: aiFields.optional() });

export const extensionPromptsSchema = listPromptsSchema.pick({ q: true });
