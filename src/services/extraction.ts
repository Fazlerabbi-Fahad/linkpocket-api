import type { Types } from "mongoose";
import { Article, type ArticleDoc } from "../models/Article";
import { Link } from "../models/Link";
import { parseArticle } from "./article";
import { createQueue } from "./queue";
import { fetchPage } from "./safeFetch";

const MAX_PAGE_BYTES = 2 * 1024 * 1024;

export const extractionQueue = createQueue({ concurrency: 2, timeoutMs: 20_000 });

type Target = { linkId: Types.ObjectId; userId: Types.ObjectId };

/** Records the outcome, unless the link has since been deleted or pointed elsewhere. */
async function save({ linkId, userId }: Target, url: string, fields: Record<string, unknown>) {
  if (!(await Link.exists({ _id: linkId, userId, url }))) return;
  // No upsert: deleting the link removes the article, and it must stay removed.
  await Article.updateOne({ linkId, userId }, fields);
}

/** Queues a fetch for an article record that already exists. */
export function enqueueExtraction(target: Target): boolean {
  let url = "";
  return extractionQueue.push(
    String(target.linkId),
    async (signal) => {
      const link = await Link.findOne({ _id: target.linkId, userId: target.userId });
      if (!link) return;
      url = link.url;

      const page = await fetchPage(url, { maxBytes: MAX_PAGE_BYTES, timeoutMs: 10_000 });
      if (signal.aborted) return;
      const article = parseArticle(page.html, page.url);
      await save(
        target,
        url,
        article ? { ...article, extractStatus: "ok", extractedAt: new Date() } : { extractStatus: "failed" },
      );
    },
    // Earlier content, if any, is left in place.
    () => save(target, url, { extractStatus: "failed" }),
  );
}

/** Marks the article pending and fetches it in the background. */
export async function requestExtraction(userId: Types.ObjectId, linkId: Types.ObjectId): Promise<ArticleDoc> {
  const article = await Article.findOneAndUpdate(
    { linkId, userId },
    { extractStatus: "pending" },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  );
  enqueueExtraction({ linkId, userId });
  return article;
}

/** The queue lives in memory, so work left over from a restart is picked up again. */
export async function resumePendingExtractions() {
  const pending = await Article.find({ extractStatus: "pending" }).select("linkId userId").limit(1_000);
  for (const { linkId, userId } of pending) enqueueExtraction({ linkId, userId });
  if (pending.length) console.log(`[extract] resumed ${pending.length} pending article(s)`);
}
