import { z } from "zod";
import { objectId } from "./common";

export const MAX_TAG_LENGTH = 30;
export const MAX_TAGS_PER_LINK = 20;

/** The one stored form of a tag: lowercase, trimmed, single spaces. Commas separate tags in URLs. */
export const tag = z
  .string()
  .max(200, "Tag is too long")
  .transform((value) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase())
  .pipe(
    z
      .string()
      .min(1, "Tags cannot be empty")
      .max(MAX_TAG_LENGTH, `Tags can be up to ${MAX_TAG_LENGTH} characters`)
      .refine((value) => !value.includes(","), "Tags cannot contain commas"),
  );

/** Duplicates are dropped before the count is checked. */
export const tagList = z
  .array(tag)
  .max(100, "Too many tags")
  .transform((tags) => [...new Set(tags)])
  .refine((tags) => tags.length <= MAX_TAGS_PER_LINK, `A link can have up to ${MAX_TAGS_PER_LINK} tags`);

export const renameTagSchema = z
  .object({ from: tag, to: tag })
  .refine(({ from, to }) => from !== to, "The new name is the same");

export const deleteTagSchema = z.object({ name: tag });

export const bulkTagsSchema = z
  .object({
    linkIds: z.array(objectId).min(1).max(100),
    add: tagList.default([]),
    remove: tagList.default([]),
  })
  .refine(({ add, remove }) => add.length + remove.length > 0, "Give tags to add or remove")
  .refine(({ add, remove }) => !add.some((t) => remove.includes(t)), "A tag cannot be both added and removed");
