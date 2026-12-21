"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractionQueue = void 0;
exports.enqueueExtraction = enqueueExtraction;
exports.requestExtraction = requestExtraction;
exports.resumePendingExtractions = resumePendingExtractions;
const Article_1 = require("../models/Article");
const Link_1 = require("../models/Link");
const article_1 = require("./article");
const queue_1 = require("./queue");
const safeFetch_1 = require("./safeFetch");
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
exports.extractionQueue = (0, queue_1.createQueue)({ concurrency: 2, timeoutMs: 20_000 });
/** Records the outcome, unless the link has since been deleted or pointed elsewhere. */
async function save({ linkId, userId }, url, fields) {
    if (!(await Link_1.Link.exists({ _id: linkId, userId, url })))
        return;
    // No upsert: deleting the link removes the article, and it must stay removed.
    await Article_1.Article.updateOne({ linkId, userId }, fields);
}
/** Queues a fetch for an article record that already exists. */
function enqueueExtraction(target) {
    let url = "";
    return exports.extractionQueue.push(String(target.linkId), async (signal) => {
        const link = await Link_1.Link.findOne({ _id: target.linkId, userId: target.userId });
        if (!link)
            return;
        url = link.url;
        const page = await (0, safeFetch_1.fetchPage)(url, { maxBytes: MAX_PAGE_BYTES, timeoutMs: 10_000 });
        if (signal.aborted)
            return;
        const article = (0, article_1.parseArticle)(page.html, page.url);
        await save(target, url, article ? { ...article, extractStatus: "ok", extractedAt: new Date() } : { extractStatus: "failed" });
    }, 
    // Earlier content, if any, is left in place.
    () => save(target, url, { extractStatus: "failed" }));
}
/** Marks the article pending and fetches it in the background. */
async function requestExtraction(userId, linkId) {
    const article = await Article_1.Article.findOneAndUpdate({ linkId, userId }, { extractStatus: "pending" }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true });
    enqueueExtraction({ linkId, userId });
    return article;
}
/** The queue lives in memory, so work left over from a restart is picked up again. */
async function resumePendingExtractions() {
    const pending = await Article_1.Article.find({ extractStatus: "pending" }).select("linkId userId").limit(1_000);
    for (const { linkId, userId } of pending)
        enqueueExtraction({ linkId, userId });
    if (pending.length)
        console.log(`[extract] resumed ${pending.length} pending article(s)`);
}
