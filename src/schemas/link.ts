import { z } from "zod";
import { LINK_KINDS, LINK_STATUSES } from "../models/Link";
import { normalizeUrl, parseWebUrl } from "../utils/url";
import { aiFields, platform } from "./ai";
import { hasSomething, objectId } from "./common";
import { tagList } from "./tag";

const url = z
  .string()
  .max(2048, "URL is too long")
  .transform((value, ctx) => {
    const parsed = parseWebUrl(value);
    if (!parsed) {
      ctx.addIssue({ code: "custom", message: "Enter a valid http or https URL" });
      return z.NEVER;
    }
    return { href: parsed.href, normalized: normalizeUrl(parsed.href) };
  });

const title = z.string().trim().max(300, "Title is too long");
const description = z.string().trim().max(1000, "Description is too long");
const notes = z.string().trim().max(5000, "Notes are too long");
const status = z.enum(LINK_STATUSES);

export const linkFields = z.object({
  url,
  title: title.optional(),
  notes: notes.optional(),
  tags: tagList.optional(),
  collectionId: objectId.optional(),
  readLater: z.boolean().optional(),
});

export const createLinkSchema = linkFields
  .extend({ url: url.optional(), kind: z.enum(LINK_KINDS).default("link"), ai: aiFields.optional() })
  // An output may take its address from the conversation it came from.
  .refine((v) => v.url || (v.kind === "ai_output" && v.ai?.sourceConversationId), { message: "Enter a URL", path: ["url"] });

export const updateLinkSchema = z
  .object({
    url,
    title: title.min(1, "Title is required"),
    description,
    notes,
    tags: tagList,
    collectionId: objectId,
    isFavorite: z.boolean(),
    status,
    ai: aiFields,
  })
  .partial()
  .refine(hasSomething, "Nothing to update");

export const statusSchema = z.object({ status });

export const moveLinksSchema = z.object({
  linkIds: z.array(objectId).min(1).max(100),
  collectionId: objectId,
});

export const listLinksSchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  collectionId: objectId.optional(),
  status: status.optional(),
  favorite: z.enum(["true", "false"]).optional(),
  kind: z.enum(LINK_KINDS).optional(),
  platform: platform.optional(),
});

export const bulkDeleteSchema = z.object({ linkIds: z.array(objectId).min(1).max(100) });
