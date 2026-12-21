import type { Types } from "mongoose";
import { Collection, type CollectionDoc } from "../models/Collection";
import { Link, savedKinds, type LinkDoc } from "../models/Link";
import { Prompt, type PromptDoc } from "../models/Prompt";

export const EXPORT_FORMATS = {
  html: { type: "text/html; charset=utf-8", write: bookmarksHtml },
  csv: { type: "text/csv; charset=utf-8", write: csvFile },
  json: { type: "application/json; charset=utf-8", write: jsonFile },
};

const links = (filter: object) =>
  Link.find(filter).sort({ createdAt: -1, _id: -1 }).cursor() as AsyncIterable<LinkDoc>;

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/** "Parent / Child", or empty for Unsorted. */
function pathNames(collections: CollectionDoc[]) {
  const byId = new Map(collections.map((c) => [String(c._id), c]));
  return (id: unknown) => {
    const c = byId.get(String(id));
    if (!c || c.isDefault) return "";
    const parent = c.parentId && byId.get(String(c.parentId));
    return parent ? `${parent.name} / ${c.name}` : c.name;
  };
}

async function* bookmarksHtml(userId: Types.ObjectId) {
  const collections = await Collection.find({ userId }).sort({ position: 1, createdAt: 1 });

  async function* entries(collectionId: Types.ObjectId, indent: string): AsyncGenerator<string> {
    for await (const l of links({ userId, collectionId, kind: savedKinds() })) {
      const tags = l.tags.length ? ` TAGS="${escapeHtml(l.tags.join(","))}"` : "";
      const attributes = `HREF="${escapeHtml(l.url)}" ADD_DATE="${seconds(l.createdAt)}"${tags}`;
      yield `${indent}<DT><A ${attributes}>${escapeHtml(l.title)}</A>\n`;
      if (l.notes) yield `${indent}<DD>${escapeHtml(l.notes)}\n`;
    }
  }

  async function* folder(c: CollectionDoc, indent: string): AsyncGenerator<string> {
    yield `${indent}<DT><H3 ADD_DATE="${seconds(c.createdAt)}">${escapeHtml(c.name)}</H3>\n${indent}<DL><p>\n`;
    yield* entries(c._id, `${indent}    `);
    for (const child of collections.filter((x) => String(x.parentId) === String(c._id))) {
      yield* folder(child, `${indent}    `);
    }
    yield `${indent}</DL><p>\n`;
  }

  yield '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n';
  yield "<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n";
  for (const c of collections.filter((x) => !x.parentId)) {
    // Unsorted links go at the top level, without a folder.
    if (c.isDefault) yield* entries(c._id, "    ");
    else yield* folder(c, "    ");
  }
  yield "</DL><p>\n";
}

/** Quoted, and guarded so a spreadsheet never runs a value as a formula. */
const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

async function* csvFile(userId: Types.ObjectId) {
  const path = pathNames(await Collection.find({ userId }));
  yield "url,title,tags,notes,collection,description,created,status,favorite\r\n";
  for await (const l of links({ userId, kind: savedKinds() })) {
    const row = [
      l.url,
      l.title,
      l.tags.join(","),
      l.notes,
      path(l.collectionId),
      l.description,
      l.createdAt.toISOString(),
      l.status,
      String(l.isFavorite),
    ];
    yield `${row.map(cell).join(",")}\r\n`;
  }
}

async function* jsonFile(userId: Types.ObjectId) {
  const collections = await Collection.find({ userId });
  const path = pathNames(collections);
  const described = collections
    .filter((c) => !c.isDefault)
    .map((c) => ({ path: path(c._id), type: c.type, description: c.description, projectStatus: c.projectStatus }));
  yield `{"exportedAt":${JSON.stringify(new Date())},"collections":${JSON.stringify(described)},"links":[`;
  let separator = "\n";
  for await (const l of links({ userId })) {
    const entry = {
      id: String(l._id),
      kind: l.kind,
      ...(l.ai && {
        ai: {
          platform: l.ai.platform,
          purpose: l.ai.purpose,
          workStatus: l.ai.workStatus,
          summary: l.ai.summary,
          content: l.ai.content,
          sourceConversationId: l.ai.sourceConversationId ? String(l.ai.sourceConversationId) : undefined,
        },
      }),
      url: l.url,
      title: l.title,
      description: l.description,
      notes: l.notes,
      tags: l.tags,
      collection: path(l.collectionId),
      isFavorite: l.isFavorite,
      status: l.status,
      readLater: l.readLater,
      readProgress: l.readProgress,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
    };
    yield separator + JSON.stringify(entry);
    separator = ",\n";
  }
  yield '\n],"prompts":[';
  separator = "\n";
  for await (const p of Prompt.find({ userId }).sort({ createdAt: -1, _id: -1 }).cursor() as AsyncIterable<PromptDoc>) {
    const { title, body, tags, platformHint, isFavorite, useCount, lastUsedAt, createdAt } = p;
    const project = path(p.collectionId);
    yield separator + JSON.stringify({ title, body, tags, platformHint, project, isFavorite, useCount, lastUsedAt, createdAt });
    separator = ",\n";
  }
  yield "\n]}\n";
}
