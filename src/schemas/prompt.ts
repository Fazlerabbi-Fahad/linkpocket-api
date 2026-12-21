import { z } from "zod";
import { longText, platform } from "./ai";
import { hasSomething, objectId } from "./common";
import { toSearchTerms, MAX_QUERY_LENGTH } from "./search";
import { tagList } from "./tag";

const fields = {
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long"),
  body: longText.refine((v) => v.trim().length > 0, "Write the prompt"),
  tags: tagList,
  platformHint: platform,
  collectionId: objectId.nullable(),
  isFavorite: z.boolean(),
};

export const createPromptSchema = z.object(fields).partial().extend({ title: fields.title, body: fields.body });
export const updatePromptSchema = z.object(fields).partial().refine(hasSomething, "Nothing to update");

export const listPromptsSchema = z.object({
  q: z.string().max(MAX_QUERY_LENGTH).transform(toSearchTerms).default(""),
  tags: z
    .string()
    .max(1000)
    .transform((value) => value.split(",").filter((part) => part.trim()))
    .pipe(tagList)
    .default([]),
  projectId: objectId.optional(),
  platform: platform.optional(),
  favorite: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
