"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.forgetConversations = exports.notFetchable = exports.isFetchable = void 0;
exports.assertOwnsCollection = assertOwnsCollection;
exports.readMetadata = readMetadata;
exports.findConversation = findConversation;
exports.assertAiAllowed = assertAiAllowed;
exports.createLink = createLink;
const shared_1 = require("@linkpocket/shared");
const checkLinkLimit_1 = require("../middleware/checkLinkLimit");
const Collection_1 = require("../models/Collection");
const Link_1 = require("../models/Link");
const errors_1 = require("../utils/errors");
const collections_1 = require("./collections");
const entitlements_1 = require("./entitlements");
const extraction_1 = require("./extraction");
const metadata_1 = require("./metadata");
const metadataBackfill_1 = require("./metadataBackfill");
async function assertOwnsCollection(id, userId) {
    if (!(await Collection_1.Collection.exists({ _id: id, userId })))
        throw new errors_1.AppError(404, "Collection not found");
}
/** A page that cannot be read never stops the link from being saved. */
async function readMetadata(url) {
    try {
        const metadata = await (0, metadata_1.fetchMetadata)(url);
        return { ...metadata, title: metadata.title || url.slice(0, 300) };
    }
    catch {
        return { title: url.slice(0, 300), description: "", faviconUrl: "", previewImage: "" };
    }
}
/** AI pages sit behind a sign-in. Their content is never fetched, for metadata or for reading later. */
const isFetchable = (kind, url) => kind === "link" && (0, shared_1.detectPlatform)(url) === "other";
exports.isFetchable = isFetchable;
const notFetchable = () => new errors_1.AppError(400, "AI conversations need a sign-in, so LinkPocket does not fetch them for reading");
exports.notFetchable = notFetchable;
async function findConversation(id, userId) {
    const conversation = await Link_1.Link.findOne({ _id: id, userId, kind: "ai_conversation" });
    if (!conversation)
        throw new errors_1.AppError(404, "Conversation not found");
    return conversation;
}
/** Rules that depend on the kind, applied when saving and when editing. */
function assertAiAllowed(kind, ai) {
    if (kind === "link" && ai)
        throw new errors_1.AppError(400, "Only AI items have AI details");
    if (kind !== "ai_output" && (ai?.content || ai?.sourceConversationId)) {
        throw new errors_1.AppError(400, "Only outputs have content and a source conversation");
    }
}
/** The one way a link is saved. An address that is already saved is returned, not duplicated. */
async function createLink(user, { kind = "link", ai, url: given, title, notes, tags, collectionId, readLater }, { source, deferMetadata }) {
    if (kind !== "link")
        await (0, entitlements_1.assertFeature)(user, "aiWorkspace");
    assertAiAllowed(kind, ai);
    const conversation = ai?.sourceConversationId ? await findConversation(ai.sourceConversationId, user._id) : null;
    const url = given ?? (conversation && { href: conversation.url, normalized: conversation.normalizedUrl });
    if (!url)
        throw new errors_1.AppError(400, "Enter a URL");
    const saved = () => Link_1.Link.findOne({ userId: user._id, normalizedUrl: url.normalized, kind: (0, Link_1.savedKinds)() });
    // Checked first: an existing link is reported whatever the plan allows. Outputs may repeat.
    const existing = kind === "ai_output" ? null : await saved();
    if (existing)
        return { link: existing, created: false };
    const fetchable = (0, exports.isFetchable)(kind, url.href);
    if (readLater) {
        if (!fetchable)
            throw (0, exports.notFetchable)();
        await (0, entitlements_1.assertFeature)(user, "readLater");
    }
    if (collectionId)
        await assertOwnsCollection(collectionId, user._id);
    const full = await (0, checkLinkLimit_1.overLinkCap)(user, 1);
    if (full)
        throw (0, checkLinkLimit_1.limitReached)(full);
    const fallback = { title: url.href.slice(0, 300), description: "", faviconUrl: "", previewImage: "" };
    const metadata = !fetchable
        ? fallback
        : deferMetadata
            ? { ...fallback, metadataPending: true }
            : await readMetadata(url.href);
    let link;
    try {
        link = await Link_1.Link.create({
            ...metadata,
            ...(title && { title }),
            kind,
            ...(kind !== "link" && { ai: { ...ai, platform: ai?.platform ?? (0, shared_1.detectPlatform)(url.href) } }),
            notes,
            tags,
            readLater,
            source,
            url: url.href,
            normalizedUrl: url.normalized,
            collectionId: collectionId ?? (await (0, collections_1.ensureUnsorted)(user._id))._id,
            userId: user._id,
        });
    }
    catch (err) {
        // The unique index covers two saves of the same address at once.
        const other = err.code === 11000 ? await saved() : null;
        if (other)
            return { link: other, created: false };
        throw err;
    }
    // Saves that ran at the same time can all pass the first check, so check again.
    const over = await (0, checkLinkLimit_1.overLinkCap)(user);
    if (over) {
        await link.deleteOne();
        throw (0, checkLinkLimit_1.limitReached)(over);
    }
    // Both run in the background, so saving does not wait for them.
    if (metadata !== fallback && deferMetadata)
        void (0, metadataBackfill_1.startMetadataBackfill)();
    if (readLater)
        await (0, extraction_1.requestExtraction)(user._id, link._id);
    return { link, created: true };
}
/** Outputs outlive the conversation they came from; only the pointer is cleared. */
const forgetConversations = (userId, ids) => Link_1.Link.updateMany({ userId, "ai.sourceConversationId": { $in: ids } }, { $unset: { "ai.sourceConversationId": 1 } });
exports.forgetConversations = forgetConversations;
