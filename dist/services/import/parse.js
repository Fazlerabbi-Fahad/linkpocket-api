"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.yieldToServer = exports.MAX_ROWS = exports.noExtras = exports.FORMATS = void 0;
exports.decode = decode;
exports.detectFormat = detectFormat;
exports.parseBackup = parseBackup;
exports.parseFile = parseFile;
const csv_parse_1 = require("csv-parse");
const htmlparser2_1 = require("htmlparser2");
const errors_1 = require("../../utils/errors");
exports.FORMATS = ["bookmarks", "pocket", "raindrop", "csv", "linkpocket"];
const noExtras = () => ({ collections: [], prompts: [] });
exports.noExtras = noExtras;
const list = (value) => (Array.isArray(value) ? value : []);
const string = (value) => (typeof value === "string" ? value : "");
function readBackup(text) {
    let data;
    try {
        data = JSON.parse(text);
    }
    catch {
        throw new errors_1.AppError(400, "This JSON file is damaged");
    }
    const rows = [];
    for (const item of list(data?.links)) {
        const l = (item ?? {});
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
    if (prompts.length > exports.MAX_ROWS)
        throw new errors_1.AppError(400, `A file can hold at most ${exports.MAX_ROWS} prompts`);
    return { rows, collections: list(data?.collections).slice(0, 5_000), prompts };
}
exports.MAX_ROWS = 50_000;
const CHUNK = 64 * 1024;
/** Lets other requests run between pieces of a large file. */
const yieldToServer = () => new Promise((resolve) => setImmediate(resolve));
exports.yieldToServer = yieldToServer;
function decode(file) {
    const encoding = file[0] === 0xff && file[1] === 0xfe ? "utf-16le" : file[0] === 0xfe && file[1] === 0xff ? "utf-16be" : "utf-8";
    const text = new TextDecoder(encoding).decode(file);
    if (text.includes("\0"))
        throw new errors_1.AppError(400, "This is not a text file");
    return text;
}
const firstLine = (text) => text.slice(0, 4096).split(/\r?\n/, 1)[0];
const delimiterOf = (line) => [",", ";", "\t"].reduce((best, d) => (line.split(d).length > line.split(best).length ? d : best));
const headerNames = (line) => line.split(delimiterOf(line)).map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
/** Decides from the content; the file name is not trusted. */
function detectFormat(text) {
    const head = text.slice(0, CHUNK);
    if (/^\uFEFF?\s*\{/.test(head)) {
        if (/"(links|prompts|collections)"\s*:/.test(head))
            return "linkpocket";
    }
    else if (/^\s*</.test(head)) {
        if (/NETSCAPE-Bookmark-file/i.test(head))
            return "bookmarks";
        if (/<title>\s*Pocket Export/i.test(head) || /<a\s[^>]*time_added=/i.test(head))
            return "pocket";
        if (/<dl[\s>]/i.test(head) && /<a\s[^>]*href=/i.test(head))
            return "bookmarks";
    }
    else {
        const headers = headerNames(firstLine(text));
        if (headers.includes("url")) {
            if (headers.includes("folder") && headers.includes("excerpt"))
                return "raindrop";
            // Pocket's later exports were CSV.
            if (headers.includes("time_added") && headers.includes("status"))
                return "pocket";
            return "csv";
        }
    }
    throw new errors_1.AppError(400, "Unrecognised file. Upload bookmarks HTML, a Pocket export, or a CSV with a url column.");
}
function add(rows, row) {
    if (rows.length >= exports.MAX_ROWS) {
        throw new errors_1.AppError(400, `A file can hold at most ${exports.MAX_ROWS} links. Split it and try again.`);
    }
    rows.push(row);
}
/** Netscape bookmarks and Pocket HTML: links in <a>, folders as <h3> followed by <dl>. */
async function parseHtml(text, format) {
    const rows = [];
    // One entry per open <dl>; null for lists that are not a user's folder.
    const folders = [];
    let heading = null;
    let pending = null;
    let link = null;
    let last = null;
    let target = null;
    let section = "";
    const endNotes = () => {
        if (target === "notes")
            target = null;
    };
    const parser = new htmlparser2_1.Parser({
        onopentag(name, attrs) {
            if (name === "br") {
                if (target === "notes" && last)
                    last.notes += "\n";
                return;
            }
            endNotes();
            if (name === "h1") {
                target = "section";
                section = "";
            }
            else if (name === "h3") {
                target = "heading";
                // The browser's own root folders (bookmarks bar, "other") are not the user's folders.
                heading = {
                    text: "",
                    container: attrs.personal_toolbar_folder === "true" || attrs.unfiled_bookmarks_folder === "true",
                };
                last = null;
            }
            else if (name === "dl") {
                folders.push(pending);
                pending = null;
            }
            else if (name === "a" && attrs.href !== undefined) {
                link = {
                    url: attrs.href,
                    title: "",
                    tags: attrs.tags?.split(",") ?? [],
                    addedAt: attrs.add_date ?? attrs.time_added,
                    folder: folders.filter((f) => Boolean(f)),
                    ...(format === "pocket" && /archive/i.test(section) && { status: "read" }),
                };
                target = "title";
            }
            else if (name === "dd" && last) {
                target = "notes";
                last.notes = "";
            }
        },
        ontext(data) {
            if (target === "title" && link)
                link.title += data;
            else if (target === "heading" && heading)
                heading.text += data;
            else if (target === "notes" && last)
                last.notes += data;
            else if (target === "section")
                section += data;
        },
        onclosetag(name) {
            if (name === "a" && link) {
                add(rows, link);
                last = link;
                link = null;
                target = null;
            }
            else if (name === "h3" && heading) {
                const title = heading.text.trim();
                const isRoot = heading.container || /^(BookmarksBar|BookmarksMenu)$/.test(title);
                pending = isRoot ? null : title === "com.apple.ReadingList" ? "Reading List" : title;
                heading = null;
                target = null;
            }
            else if (name === "h1") {
                target = null;
            }
            else if (name === "dl") {
                endNotes();
                folders.pop();
                last = null;
            }
            else if (name === "dd") {
                endNotes();
            }
        },
    }, { decodeEntities: true });
    for (let i = 0; i < text.length; i += CHUNK) {
        parser.write(text.slice(i, i + CHUNK));
        await (0, exports.yieldToServer)();
    }
    parser.end();
    return rows;
}
/** Spreadsheet programs run cells starting with these as formulas, so exports prefix them with '. */
const unguard = (value) => value.replace(/^'(?=[=+\-@\t\r])/, "");
async function parseCsv(text, format) {
    const rows = [];
    const parser = (0, csv_parse_1.parse)({
        columns: (headers) => headers.map((h) => h.trim().toLowerCase()),
        delimiter: delimiterOf(firstLine(text)),
        skip_empty_lines: true,
        relax_column_count: true,
        relax_quotes: true,
        max_record_size: 100_000,
    });
    const feed = (async () => {
        for (let i = 0; i < text.length && !parser.destroyed; i += CHUNK) {
            parser.write(text.slice(i, i + CHUNK));
            await (0, exports.yieldToServer)();
        }
        if (!parser.destroyed)
            parser.end();
    })();
    try {
        for await (const record of parser) {
            const get = (...names) => {
                for (const name of names)
                    if (record[name])
                        return unguard(record[name]);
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
    }
    catch (err) {
        if (err instanceof errors_1.AppError)
            throw err;
        throw new errors_1.AppError(400, "This CSV file is malformed. Check for unmatched quotes.");
    }
    await feed;
    return rows;
}
async function parseBackup(text, format) {
    if (format !== "linkpocket")
        return { rows: await parseFile(text, format), ...(0, exports.noExtras)() };
    await (0, exports.yieldToServer)();
    return readBackup(text);
}
async function parseFile(text, format) {
    await (0, exports.yieldToServer)();
    if (format === "linkpocket")
        return readBackup(text).rows;
    const isHtml = format === "bookmarks" || (format === "pocket" && /^\s*</.test(text));
    return isHtml ? parseHtml(text, format) : parseCsv(text, format);
}
