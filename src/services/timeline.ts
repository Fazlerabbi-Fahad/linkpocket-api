import type { Types } from "mongoose";
import type { z } from "zod";
import { Link, toPublicLink } from "../models/Link";
import { Prompt, toPublicPrompt } from "../models/Prompt";
import type { timelineSchema } from "../schemas/timeline";

type Query = z.output<typeof timelineSchema>;

/** One page of a user's history, newest first, merged from links (all kinds) and prompts. */
export async function timeline(userId: Types.ObjectId, q: Query, projectId?: Types.ObjectId) {
  const date = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
  // Entries made in the same millisecond are ordered by id, so none is skipped or repeated between pages.
  const after = q.cursor && {
    $or: [{ createdAt: { $lt: q.cursor.date } }, { createdAt: q.cursor.date, _id: { $lt: q.cursor.id } }],
  };
  const base = {
    userId,
    ...(projectId && { collectionId: projectId }),
    ...((q.from || q.to) && { createdAt: date }),
    ...after,
  };
  const newest = { createdAt: -1, _id: -1 } as const;
  const take = q.limit + 1;

  const [links, prompts] = await Promise.all([
    q.kind === "prompt"
      ? []
      : Link.find({ ...base, ...(q.kind && { kind: q.kind }), ...(q.platform && { "ai.platform": q.platform }) })
          .sort(newest)
          .limit(take),
    q.kind && q.kind !== "prompt"
      ? []
      : Prompt.find({ ...base, ...(q.platform && { platformHint: q.platform }) })
          .sort(newest)
          .limit(take),
  ]);

  const entries = [
    ...links.map((l) => ({ id: l.id as string, at: l.createdAt, item: { kind: l.kind, date: l.createdAt, link: toPublicLink(l) } })),
    ...prompts.map((p) => ({ id: p.id as string, at: p.createdAt, item: { kind: "prompt" as const, date: p.createdAt, prompt: toPublicPrompt(p) } })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1));

  const page = entries.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: page.map((e) => e.item),
    nextCursor: entries.length > q.limit && last ? `${last.at.getTime()}_${last.id}` : null,
  };
}
