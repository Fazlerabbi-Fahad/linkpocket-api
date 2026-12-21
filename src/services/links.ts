import { detectPlatform } from "@linkpocket/shared";
import type { Types } from "mongoose";
import type { z } from "zod";
import { limitReached, overLinkCap } from "../middleware/checkLinkLimit";
import { Collection } from "../models/Collection";
import { Link, savedKinds, type LINK_KINDS, type LinkDoc } from "../models/Link";
import type { UserDoc } from "../models/User";
import type { aiFields } from "../schemas/ai";
import { AppError } from "../utils/errors";
import { ensureUnsorted } from "./collections";
import { assertFeature } from "./entitlements";
import { requestExtraction } from "./extraction";
import { fetchMetadata, type Metadata } from "./metadata";
import { startMetadataBackfill } from "./metadataBackfill";

export async function assertOwnsCollection(id: string, userId: Types.ObjectId) {
  if (!(await Collection.exists({ _id: id, userId }))) throw new AppError(404, "Collection not found");
}

/** A page that cannot be read never stops the link from being saved. */
export async function readMetadata(url: string): Promise<Metadata> {
  try {
    const metadata = await fetchMetadata(url);
    return { ...metadata, title: metadata.title || url.slice(0, 300) };
  } catch {
    return { title: url.slice(0, 300), description: "", faviconUrl: "", previewImage: "" };
  }
}

/** AI pages sit behind a sign-in. Their content is never fetched, for metadata or for reading later. */
export const isFetchable = (kind: string, url: string) => kind === "link" && detectPlatform(url) === "other";

export const notFetchable = () =>
  new AppError(400, "AI conversations need a sign-in, so LinkPocket does not fetch them for reading");

export async function findConversation(id: string, userId: Types.ObjectId): Promise<LinkDoc> {
  const conversation = await Link.findOne({ _id: id, userId, kind: "ai_conversation" });
  if (!conversation) throw new AppError(404, "Conversation not found");
  return conversation;
}

export type AiInput = z.output<typeof aiFields>;

/** Rules that depend on the kind, applied when saving and when editing. */
export function assertAiAllowed(kind: string, ai: AiInput | undefined) {
  if (kind === "link" && ai) throw new AppError(400, "Only AI items have AI details");
  if (kind !== "ai_output" && (ai?.content || ai?.sourceConversationId)) {
    throw new AppError(400, "Only outputs have content and a source conversation");
  }
}

export type NewLink = {
  kind?: (typeof LINK_KINDS)[number];
  ai?: AiInput;
  /** Optional only for an output that names its source conversation. */
  url?: { href: string; normalized: string };
  title?: string;
  notes?: string;
  tags?: string[];
  collectionId?: string;
  readLater?: boolean;
};

type Options = {
  source: "web" | "extension";
  /** Fetch the page preview after responding, for clients that must answer quickly. */
  deferMetadata?: boolean;
};

/** The one way a link is saved. An address that is already saved is returned, not duplicated. */
export async function createLink(
  user: UserDoc,
  { kind = "link", ai, url: given, title, notes, tags, collectionId, readLater }: NewLink,
  { source, deferMetadata }: Options,
): Promise<{ link: LinkDoc; created: boolean }> {
  if (kind !== "link") await assertFeature(user, "aiWorkspace");
  assertAiAllowed(kind, ai);
  const conversation = ai?.sourceConversationId ? await findConversation(ai.sourceConversationId, user._id) : null;
  const url = given ?? (conversation && { href: conversation.url, normalized: conversation.normalizedUrl });
  if (!url) throw new AppError(400, "Enter a URL");

  const saved = () => Link.findOne({ userId: user._id, normalizedUrl: url.normalized, kind: savedKinds() });
  // Checked first: an existing link is reported whatever the plan allows. Outputs may repeat.
  const existing = kind === "ai_output" ? null : await saved();
  if (existing) return { link: existing, created: false };

  const fetchable = isFetchable(kind, url.href);
  if (readLater) {
    if (!fetchable) throw notFetchable();
    await assertFeature(user, "readLater");
  }
  if (collectionId) await assertOwnsCollection(collectionId, user._id);
  const full = await overLinkCap(user, 1);
  if (full) throw limitReached(full);

  const fallback = { title: url.href.slice(0, 300), description: "", faviconUrl: "", previewImage: "" };
  const metadata = !fetchable
    ? fallback
    : deferMetadata
      ? { ...fallback, metadataPending: true }
      : await readMetadata(url.href);
  let link: LinkDoc;
  try {
    link = await Link.create({
      ...metadata,
      ...(title && { title }),
      kind,
      ...(kind !== "link" && { ai: { ...ai, platform: ai?.platform ?? detectPlatform(url.href) } }),
      notes,
      tags,
      readLater,
      source,
      url: url.href,
      normalizedUrl: url.normalized,
      collectionId: collectionId ?? (await ensureUnsorted(user._id))._id,
      userId: user._id,
    });
  } catch (err) {
    // The unique index covers two saves of the same address at once.
    const other = (err as { code?: number }).code === 11000 ? await saved() : null;
    if (other) return { link: other, created: false };
    throw err;
  }

  // Saves that ran at the same time can all pass the first check, so check again.
  const over = await overLinkCap(user);
  if (over) {
    await link.deleteOne();
    throw limitReached(over);
  }
  // Both run in the background, so saving does not wait for them.
  if (metadata !== fallback && deferMetadata) void startMetadataBackfill();
  if (readLater) await requestExtraction(user._id, link._id);
  return { link, created: true };
}

/** Outputs outlive the conversation they came from; only the pointer is cleared. */
export const forgetConversations = (userId: Types.ObjectId, ids: string[]) =>
  Link.updateMany({ userId, "ai.sourceConversationId": { $in: ids } }, { $unset: { "ai.sourceConversationId": 1 } });
