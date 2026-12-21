import { parse as csv } from "csv-parse";
import { Parser } from "htmlparser2";
import { AppError } from "../../utils/errors";

export const FORMATS = ["bookmarks", "pocket", "raindrop", "csv", "linkpocket"] as const;
export type ImportFormat = (typeof FORMATS)[number];

/** One entry as found in the file. Nothing here has been validated. */
export type RawRow = {
  url: string;
  title?: string;
  notes?: string;
  description?: string;
  tags?: string[];
  folder?: string[];
  addedAt?: string;
  status?: string;
  favorite?: string;
  cover?: string;
  // Only in LinkPocket's own JSON.
  kind?: unknown;
  ai?: unknown;
  exportId?: unknown;
};

/** The parts of a LinkPocket JSON export besides its links. Nothing here has been validated. */
export type Extras = { collections: unknown[]; prompts: unknown[] };
export const noExtras = (): Extras => ({ collections: [], prompts: [] });

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown) => (typeof value === "string" ? value : "");

function readBackup(text: string): { rows: RawRow[] } & Extras {
  let data: { links?: unknown; collections?: unknown; prompts?: unknown };
  try {
    data = JSON.parse(text);
  } catch {
    throw new AppError(400, "This JSON file is damaged");
  }
  const rows: RawRow[] = [];
  for (const item of list(data?.links)) {
    const l = (item ?? {}) as Record<string, unknown>;
    add(rows, {
      url: string(l.url),
      title: string(l.title),
      notes: string(l.notes),
      description: string(l.description),
      tags: list(l.tags).filter((t) => typeof t === "string"),
      folder: string(l.collection).split(/\s+\/\s+/),
      addedAt: string(l.createdAt),
      status: string(l.status),
      favorite: String(l.isFavorite === true),
      kind: l.kind,
      ai: l.ai,
      exportId: l.id,
    });
  }
  const prompts = list(data?.prompts);
  if (prompts.length > MAX_ROWS) throw new AppError(400, `A file can hold at most ${MAX_ROWS} prompts`);
  return { rows, collections: list(data?.collections).slice(0, 5_000), prompts };
}

export const MAX_ROWS = 50_000;
const CHUNK = 64 * 1024;

/** Lets other requests run between pieces of a large file. */
export const yieldToServer = () => new Promise<void>((resolve) => setImmediate(resolve));

export function decode(file: Buffer): string {
  const encoding =
    file[0] === 0xff && file[1] === 0xfe ? "utf-16le" : file[0] === 0xfe && file[1] === 0xff ? "utf-16be" : "utf-8";
  const text = new TextDecoder(encoding).decode(file);
  if (text.includes("\0")) throw new AppError(400, "This is not a text file");
  return text;
}

const firstLine = (text: string) => text.slice(0, 4096).split(/\r?\n/, 1)[0]!;
const delimiterOf = (line: string) =>
  [",", ";", "\t"].reduce((best, d) => (line.split(d).length > line.split(best).length ? d : best));
const headerNames = (line: string) =>
  line.split(delimiterOf(line)).map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());

/** Decides from the content; the file name is not trusted. */
export function detectFormat(text: string): ImportFormat {
  const head = text.slice(0, CHUNK);
  if (/^\uFEFF?\s*\{/.test(head)) {
    if (/"(links|prompts|collections)"\s*:/.test(head)) return "linkpocket";
  } else if (/^\s*</.test(head)) {
    if (/NETSCAPE-Bookmark-file/i.test(head)) return "bookmarks";
    if (/<title>\s*Pocket Export/i.test(head) || /<a\s[^>]*time_added=/i.test(head)) return "pocket";
    if (/<dl[\s>]/i.test(head) && /<a\s[^>]*href=/i.test(head)) return "bookmarks";
  } else {
    const headers = headerNames(firstLine(text));
    if (headers.includes("url")) {
      if (headers.includes("folder") && headers.includes("excerpt")) return "raindrop";
      // Pocket's later exports were CSV.
      if (headers.includes("time_added") && headers.includes("status")) return "pocket";
      return "csv";
    }
  }
  throw new AppError(400, "Unrecognised file. Upload bookmarks HTML, a Pocket export, or a CSV with a url column.");
}

function add(rows: RawRow[], row: RawRow) {
  if (rows.length >= MAX_ROWS) {
    throw new AppError(400, `A file can hold at most ${MAX_ROWS} links. Split it and try again.`);
  }
  rows.push(row);
}

/** Netscape bookmarks and Pocket HTML: links in <a>, folders as <h3> followed by <dl>. */
async function parseHtml(text: string, format: ImportFormat): Promise<RawRow[]> {
  const rows: RawRow[] = [];
  // One entry per open <dl>; null for lists that are not a user's folder.
  const folders: (string | null)[] = [];
  let heading: { text: string; container: boolean } | null = null;
  let pending: string | null = null;
  let link: RawRow | null = null;
  let last: RawRow | null = null;
  let target: "heading" | "title" | "notes" | "section" | null = null;
  let section = "";

  const endNotes = () => {
    if (target === "notes") target = null;
  };

  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (name === "br") {
          if (target === "notes" && last) last.notes += "\n";
          return;
        }
        endNotes();
        if (name === "h1") {
          target = "section";
          section = "";
        } else if (name === "h3") {
          target = "heading";
          // The browser's own root folders (bookmarks bar, "other") are not the user's folders.
          heading = {
            text: "",
            container: attrs.personal_toolbar_folder === "true" || attrs.unfiled_bookmarks_folder === "true",
          };
          last = null;
        } else if (name === "dl") {
          folders.push(pending);
          pending = null;
        } else if (name === "a" && attrs.href !== undefined) {
          link = {
            url: attrs.href,
            title: "",
            tags: attrs.tags?.split(",") ?? [],
            addedAt: attrs.add_date ?? attrs.time_added,
            folder: folders.filter((f): f is string => Boolean(f)),
            ...(format === "pocket" && /archive/i.test(section) && { status: "read" }),
          };
          target = "title";
        } else if (name === "dd" && last) {
          target = "notes";
          last.notes = "";
        }
      },
      ontext(data) {
        if (target === "title" && link) link.title += data;
        else if (target === "heading" && heading) heading.text += data;
        else if (target === "notes" && last) last.notes += data;
        else if (target === "section") section += data;
      },
      onclosetag(name) {
        if (name === "a" && link) {
          add(rows, link);
          last = link;
          link = null;
          target = null;
        } else if (name === "h3" && heading) {
          const title = heading.text.trim();
          const isRoot = heading.container || /^(BookmarksBar|BookmarksMenu)$/.test(title);
          pending = isRoot ? null : title === "com.apple.ReadingList" ? "Reading List" : title;
          heading = null;
          target = null;
        } else if (name === "h1") {
          target = null;
        } else if (name === "dl") {
          endNotes();
          folders.pop();
          last = null;
        } else if (name === "dd") {
          endNotes();
        }
      },
    },
    { decodeEntities: true },
  );

  for (let i = 0; i < text.length; i += CHUNK) {
    parser.write(text.slice(i, i + CHUNK));
    await yieldToServer();
  }
  parser.end();
  return rows;
}

/** Spreadsheet programs run cells starting with these as formulas, so exports prefix them with '. */
const unguard = (value: string) => value.replace(/^'(?=[=+\-@\t\r])/, "");

async function parseCsv(text: string, format: ImportFormat): Promise<RawRow[]> {
  const rows: RawRow[] = [];
  const parser = csv({
    columns: (headers: string[]) => headers.map((h) => h.trim().toLowerCase()),
    delimiter: delimiterOf(firstLine(text)),
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    max_record_size: 100_000,
  });

  const feed = (async () => {
    for (let i = 0; i < text.length && !parser.destroyed; i += CHUNK) {
      parser.write(text.slice(i, i + CHUNK));
      await yieldToServer();
    }
    if (!parser.destroyed) parser.end();
  })();

  try {
    for await (const record of parser as AsyncIterable<Record<string, string | undefined>>) {
      const get = (...names: string[]) => {
        for (const name of names) if (record[name]) return unguard(record[name]!);
        return "";
      };
      add(rows, {
        url: get("url", "link", "href"),
        title: get("title", "name"),
        notes: get("notes", "note"),
        description: get("description", "excerpt"),
        // Pocket separates tags with |.
        tags: get("tags").split(format === "pocket" ? "|" : ","),
        folder: get("folder", "collection").split(format === "raindrop" ? "/" : /\s+\/\s+/),
        addedAt: get("created", "time_added", "created_at", "date"),
        status: get("status") === "archive" ? "read" : get("status"),
        favorite: get("favorite"),
        cover: get("cover"),
      });
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, "This CSV file is malformed. Check for unmatched quotes.");
  }
  await feed;
  return rows;
}

export async function parseBackup(text: string, format: ImportFormat): Promise<{ rows: RawRow[] } & Extras> {
  if (format !== "linkpocket") return { rows: await parseFile(text, format), ...noExtras() };
  await yieldToServer();
  return readBackup(text);
}

export async function parseFile(text: string, format: ImportFormat): Promise<RawRow[]> {
  await yieldToServer();
  if (format === "linkpocket") return readBackup(text).rows;
  const isHtml = format === "bookmarks" || (format === "pocket" && /^\s*</.test(text));
  return isHtml ? parseHtml(text, format) : parseCsv(text, format);
}
