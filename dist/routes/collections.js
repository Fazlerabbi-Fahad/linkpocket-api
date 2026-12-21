"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectionsRouter = void 0;
const express_1 = require("express");
const plans_1 = require("../config/plans");
const auth_1 = require("../middleware/auth");
const requireDb_1 = require("../middleware/requireDb");
const Collection_1 = require("../models/Collection");
const Link_1 = require("../models/Link");
const Prompt_1 = require("../models/Prompt");
const collection_1 = require("../schemas/collection");
const common_1 = require("../schemas/common");
const collections_1 = require("../services/collections");
const entitlements_1 = require("../services/entitlements");
const errors_1 = require("../utils/errors");
exports.collectionsRouter = (0, express_1.Router)();
exports.collectionsRouter.use(requireDb_1.requireDb, auth_1.requireAuth);
/** Every lookup includes userId, so other users' collections look like they don't exist. */
async function findOwned(id, userId) {
    const collection = await Collection_1.Collection.findOne({ _id: id, userId });
    if (!collection)
        throw new errors_1.AppError(404, "Collection not found");
    return collection;
}
async function assertValidParent(parentId, userId, childId) {
    if (parentId === childId)
        throw new errors_1.AppError(400, "A collection cannot contain itself");
    const parent = await findOwned(parentId, userId);
    if (parent.isDefault)
        throw new errors_1.AppError(400, "Unsorted cannot contain collections");
    if (parent.parentId)
        throw new errors_1.AppError(400, "Collections can only be nested one level");
    if (childId && (await Collection_1.Collection.exists({ userId, parentId: childId }))) {
        throw new errors_1.AppError(400, "This collection has sub-collections, so it cannot be nested");
    }
}
const countLinks = (userId, collectionId) => Link_1.Link.countDocuments({ userId, collectionId });
exports.collectionsRouter.get("/", async (req, res) => {
    const userId = req.user._id;
    await (0, collections_1.ensureUnsorted)(userId);
    const [collections, counts] = await Promise.all([
        Collection_1.Collection.find({ userId }).sort({ isDefault: -1, position: 1, createdAt: 1 }),
        Link_1.Link.aggregate([
            { $match: { userId } },
            { $group: { _id: "$collectionId", count: { $sum: 1 } } },
        ]),
    ]);
    const byId = new Map(counts.map((c) => [String(c._id), c.count]));
    res.json({ items: collections.map((c) => (0, Collection_1.toPublicCollection)(c, byId.get(c.id) ?? 0)) });
});
exports.collectionsRouter.post("/", async (req, res) => {
    const userId = req.user._id;
    const data = collection_1.createCollectionSchema.parse(req.body);
    if (data.type === "project")
        await (0, entitlements_1.assertFeature)(req.user, "aiWorkspace");
    if (data.parentId)
        await assertValidParent(data.parentId, userId);
    const position = data.position ?? (await Collection_1.Collection.countDocuments({ userId }));
    const plan = plans_1.PLANS[await (0, entitlements_1.planFor)(req.user)];
    const full = () => (0, entitlements_1.planLimit)(`Your ${plan.name} plan is limited to ${plan.collectionCap} collections.`);
    const count = () => Collection_1.Collection.countDocuments({ userId, isDefault: false });
    if ((await count()) >= plan.collectionCap)
        throw full();
    const collection = await Collection_1.Collection.create({ ...data, position, userId });
    // Requests made at the same time can all pass the first check.
    if ((await count()) > plan.collectionCap) {
        await collection.deleteOne();
        throw full();
    }
    res.status(201).json({ collection: (0, Collection_1.toPublicCollection)(collection) });
});
exports.collectionsRouter.get("/:id", async (req, res) => {
    const userId = req.user._id;
    const collection = await findOwned(common_1.idParams.parse(req.params).id, userId);
    res.json({ collection: (0, Collection_1.toPublicCollection)(collection, await countLinks(userId, collection._id)) });
});
exports.collectionsRouter.patch("/:id", async (req, res) => {
    const userId = req.user._id;
    const collection = await findOwned(common_1.idParams.parse(req.params).id, userId);
    const data = collection_1.updateCollectionSchema.parse(req.body);
    if (collection.isDefault) {
        if ((data.name && data.name !== collection.name) || data.parentId || data.type === "project") {
            throw new errors_1.AppError(400, "Unsorted cannot be renamed, nested or made a project");
        }
    }
    if (data.parentId)
        await assertValidParent(data.parentId, userId, collection.id);
    if (data.type === "project" && collection.type !== "project")
        await (0, entitlements_1.assertFeature)(req.user, "aiWorkspace");
    collection.set(data);
    await collection.save();
    // Prompts can only be filed in a project.
    if (data.type === "folder")
        await Prompt_1.Prompt.updateMany({ userId, collectionId: collection._id }, { collectionId: null });
    res.json({ collection: (0, Collection_1.toPublicCollection)(collection, await countLinks(userId, collection._id)) });
});
exports.collectionsRouter.delete("/:id", async (req, res) => {
    const userId = req.user._id;
    const collection = await findOwned(common_1.idParams.parse(req.params).id, userId);
    if (collection.isDefault)
        throw new errors_1.AppError(400, "Unsorted cannot be deleted");
    // Links are moved before the delete, so a failure part-way never orphans them.
    const unsorted = await (0, collections_1.ensureUnsorted)(userId);
    const moved = await Link_1.Link.updateMany({ userId, collectionId: collection._id }, { collectionId: unsorted._id });
    // Sub-collections keep their links and become top-level.
    await Collection_1.Collection.updateMany({ userId, parentId: collection._id }, { parentId: null });
    await Prompt_1.Prompt.updateMany({ userId, collectionId: collection._id }, { collectionId: null });
    await collection.deleteOne();
    res.json({ movedLinks: moved.modifiedCount });
});
