import { z } from "zod";
import { LINK_KINDS } from "../../models/Link";
import { aiFields } from "../../schemas/ai";
import { MAX_TAGS_PER_LINK, tag } from "../../schemas/tag";
import { normalizeUrl, parseWebUrl } from "../../utils/url";
import { yieldToServer, type RawRow } from "./parse";

const text = (max: number) =>
  z
    .string()
    .default("")
    .transform((value) => value.trim().slice(0, max).trim());

/** Accepts seconds, milliseconds, microseconds or a date string. Implausible dates are ignored. */
function toDate(value: string): Date | undefined {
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

const url = z
  .string()
  .trim()
  .min(1, "No URL")
  .max(2048, "URL is too long")
  .transform((value, ctx) => {
    // Without a scheme, only something that clearly looks like a web address is accepted.
    const acceptable = /^https?:\/\//i.test(value) || /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(value);
    const parsed = acceptable ? parseWebUrl(value) : null;
    if (!parsed) {
      ctx.addIssue({ code: "custom", message: "Not a valid http or https URL" });
      return z.NEVER;
    }
    return { href: parsed.href, normalized: normalizeUrl(parsed.href) };
  });

const rowSchema = z.object({
  url,
  kind: z.enum(LINK_KINDS).catch("link"),
  ai: aiFields.extend({ sourceConversationId: z.string().max(100).optional() }).optional(),
  exportId: z.string().max(100).optional().catch(undefined),
  title: text(300),
  notes: text(5000),
  description: text(1000),
  // A bad tag is dropped rather than losing the link.
  tags: z
    .array(z.string())
    .default([])
    .transform((tags) =>
      [...new Set(tags.flatMap((t) => tag.safeParse(t).data ?? []))].slice(0, MAX_TAGS_PER_LINK),
    ),
  // One level of nesting: anything deeper joins the second level.
  folder: z
    .array(z.string())
    .default([])
    .transform((parts) => {
      const names = parts.map((p) => p.trim().slice(0, 60).trim()).filter(Boolean).slice(0, 2);
      return names[0]?.toLowerCase() === "unsorted" ? [] : names;
    }),
  addedAt: z.string().default("").transform(toDate),
  status: z.enum(["unread", "read", "archived"]).catch("unread"),
  favorite: z
    .string()
    .default("")
    .transform((v) => v.toLowerCase() === "true"),
  cover: z
    .string()
    .default("")
    .transform((v) => (/^https?:\/\//i.test(v) && v.length <= 2048 ? v : "")),
});

export type ImportRow = z.output<typeof rowSchema>;
export type RowError = { row: number; url: string; reason: string };

const MAX_ERRORS = 100;

/** What makes two entries the same. Outputs share their conversation's address, so their text counts. */
export const rowKey = (row: { kind: string; url: { normalized: string }; title: string; ai?: { content?: string } }) =>
  row.kind === "ai_output" ? JSON.stringify([row.url.normalized, row.title, row.ai?.content ?? ""]) : row.url.normalized;

/** Validates every row and removes repeats within the file. */
export async function validateRows(raw: RawRow[]) {
  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  let duplicates = 0;

  for (const [index, entry] of raw.entries()) {
    if (index % 500 === 499) await yieldToServer();
    const result = rowSchema.safeParse(entry);
    if (!result.success) {
      invalid++;
      if (errors.length < MAX_ERRORS) {
        const reason = result.error.issues[0]!.message;
        errors.push({ row: index + 1, url: String(entry.url ?? "").slice(0, 200), reason });
      }
    } else if (seen.has(rowKey(result.data))) {
      duplicates++;
    } else {
      seen.add(rowKey(result.data));
      rows.push(result.data);
    }
  }
  return { rows, errors, invalid, duplicates };
}

export function countCollections(rows: ImportRow[]): number {
  const names = new Set<string>();
  for (const { folder } of rows) {
    folder.forEach((_, i) => names.add(folder.slice(0, i + 1).join("\n").toLowerCase()));
  }
  return names.size;
}
