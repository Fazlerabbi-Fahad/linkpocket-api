import { z } from "zod";
import { listLinksSchema } from "./link";
import { tagList } from "./tag";

export const MAX_QUERY_LENGTH = 200;

/**
 * Turns user input into plain search words. In MongoDB's $search, quotes mean "phrase"
 * and a leading hyphen means "exclude"; both are removed so they are taken literally.
 */
export function toSearchTerms(input: string): string {
  return input
    .replace(/["\\\u0000-\u001f]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^-+/, ""))
    .filter(Boolean)
    .join(" ");
}

export const searchSchema = listLinksSchema.extend({
  q: z
    .string()
    .max(MAX_QUERY_LENGTH, `Search is limited to ${MAX_QUERY_LENGTH} characters`)
    .transform(toSearchTerms)
    .default(""),
  // Comma separated, e.g. tags=react,testing
  tags: z
    .string()
    .max(1000)
    .transform((value) => value.split(",").filter((part) => part.trim()))
    .pipe(tagList)
    .default([]),
  tagMatch: z.enum(["any", "all"]).default("any"),
  sort: z.enum(["relevance", "date"]).default("relevance"),
});
