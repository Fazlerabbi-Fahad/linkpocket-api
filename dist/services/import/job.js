"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.importQueue = void 0;
exports.startImport = startImport;
exports.failInterruptedImports = failInterruptedImports;
const shared_1 = require("@linkpocket/shared");
const mongoose_1 = require("mongoose");
const plans_1 = require("../../config/plans");
const Collection_1 = require("../../models/Collection");
const ImportJob_1 = require("../../models/ImportJob");
const Link_1 = require("../../models/Link");
const errors_1 = require("../../utils/errors");
const collections_1 = require("../collections");
const links_1 = require("../links");
const entitlements_1 = require("../entitlements");
const metadataBackfill_1 = require("../metadataBackfill");
const queue_1 = require("../queue");
const extras_1 = require("./extras");
const parse_1 = require("./parse");
const rows_1 = require("./rows");
const BATCH = 200;
// The same queue as article extraction, as a separate instance so neither holds up the other.
exports.importQueue = (0, queue_1.createQueue)({ concurrency: 1, timeoutMs: 10 * 60_000, maxWaiting: 20 });
/** Finds collections by name, creating the ones that are missing. */
async function collectionResolver(userId, cap, onFull, projects) {
    const unsorted = await (0, collections_1.ensureUnsorted)(userId);
    const key = (parent, name) => `${parent ?? ""}/${name.toLowerCase()}`;
    const known = new Map();
    for (const c of await Collection_1.Collection.find({ userId }))
        known.set(key(c.parentId, c.name), c._id);
    let position = known.size;
    // "Unsorted" does not count towards the cap.
    let room = cap - (await Collection_1.Collection.countDocuments({ userId, isDefault: false }));
    return async (folder) => {
        let parentId = null;
        for (const [depth, name] of folder.entries()) {
            const existing = known.get(key(parentId, name));
            if (existing) {
                parentId = existing;
                continue;
            }
            // At the cap, links go to the nearest collection that does exist.
            if (room <= 0) {
                onFull();
                break;
            }
            room--;
            const created = await Collection_1.Collection.create({
                userId,
                name,
                parentId,
                position: position++,
                // Applied only to collections this import creates; existing ones are left as they are.
                ...projects.get(folder.slice(0, depth + 1).join("\n").toLowerCase()),
            });
            known.set(key(parentId, name), created._id);
            parentId = created._id;
        }
        return parentId ?? unsorted._id;
    };
}
/** Inserts what fits and returns how each row ended up. */
async function importBatch(user, batch, resolve, 
// Maps ids in the file to ids here, so outputs find their conversations again.
ids) {
    const userId = user._id;
    const limit = plans_1.PLANS[await (0, entitlements_1.planFor)(user)].linkCap;
    const addresses = batch.map((r) => r.url.normalized);
    const [saved, outputs] = await Promise.all([
        Link_1.Link.find({ userId, normalizedUrl: { $in: addresses }, kind: (0, Link_1.savedKinds)() }).select("normalizedUrl kind"),
        Link_1.Link.find({ userId, normalizedUrl: { $in: addresses }, kind: "ai_output" }).select("normalizedUrl kind title ai.content"),
    ]);
    const byAddress = new Map(saved.map((l) => [l.normalizedUrl, l]));
    const existing = new Set([
        ...byAddress.keys(),
        ...outputs.map((l) => (0, rows_1.rowKey)({ kind: l.kind, url: { normalized: l.normalizedUrl }, title: l.title, ai: { content: l.ai?.content } })),
    ]);
    for (const r of batch) {
        const match = r.kind === "ai_conversation" ? byAddress.get(r.url.normalized) : undefined;
        if (match?.kind === "ai_conversation" && r.exportId)
            ids.set(r.exportId, match._id);
    }
    const fresh = batch.filter((r) => !existing.has((0, rows_1.rowKey)(r)));
    const room = limit === Infinity ? fresh.length : Math.max(0, limit - (await Link_1.Link.countDocuments({ userId })));
    const taken = fresh.slice(0, room);
    let duplicates = batch.length - fresh.length;
    let overLimit = fresh.length - taken.length;
    const docs = [];
    for (const row of taken) {
        const addedAt = row.addedAt ?? new Date();
        const _id = new mongoose_1.Types.ObjectId();
        if (row.kind === "ai_conversation" && row.exportId)
            ids.set(row.exportId, _id);
        docs.push({
            _id,
            userId,
            kind: row.kind,
            ...(row.kind !== "link" && {
                ai: {
                    ...row.ai,
                    platform: row.ai?.platform ?? (0, shared_1.detectPlatform)(row.url.href),
                    content: row.kind === "ai_output" ? row.ai?.content : "",
                    sourceConversationId: ids.get(row.ai?.sourceConversationId ?? ""),
                },
            }),
            url: row.url.href,
            normalizedUrl: row.url.normalized,
            title: row.title || row.url.href.slice(0, 300),
            notes: row.notes,
            description: row.description,
            tags: row.tags,
            status: row.status,
            isFavorite: row.favorite,
            previewImage: row.cover,
            collectionId: await resolve(row.folder),
            ...((0, links_1.isFetchable)(row.kind, row.url.href) && { metadataPending: true }),
            source: "import",
            createdAt: addedAt,
            updatedAt: addedAt,
        });
    }
    let inserted = [];
    if (docs.length) {
        try {
            // The given dates are kept. The unique index rejects anything saved meanwhile.
            inserted = await Link_1.Link.insertMany(docs, { ordered: false, timestamps: false });
        }
        catch (err) {
            const failure = err;
            if (!failure.writeErrors?.every((e) => (e.code ?? e.err?.code) === 11000))
                throw err;
            inserted = failure.insertedDocs ?? [];
            duplicates += failure.writeErrors.length;
        }
    }
    // Links saved by hand during the batch could push the user past the cap.
    if (limit !== Infinity) {
        const excess = Math.min(inserted.length, (await Link_1.Link.countDocuments({ userId })) - limit);
        if (excess > 0) {
            await Link_1.Link.deleteMany({ userId, _id: { $in: inserted.slice(-excess).map((l) => l._id) } });
            inserted = inserted.slice(0, -excess);
            overLimit += excess;
        }
    }
    return { imported: inserted.length, duplicates, overLimit };
}
/** A job that was cancelled stays cancelled. */
const finish = (id, status, extra = {}) => ImportJob_1.ImportJob.updateOne({ _id: id, active: true }, { status, active: false, finishedAt: new Date(), ...extra });
async function run(id, user, content, format, signal) {
    if (!(await ImportJob_1.ImportJob.findOneAndUpdate({ _id: id, status: "pending" }, { status: "running" })))
        return;
    const backup = await (0, parse_1.parseBackup)(content, format);
    const raw = backup.rows;
    const checked = await (0, rows_1.validateRows)(raw);
    const { errors, invalid, duplicates } = checked;
    const features = plans_1.PLANS[await (0, entitlements_1.planFor)(user)].features;
    // Outputs go last, after the conversations they point to.
    const rows = checked.rows
        .filter((r) => r.kind === "link" || features.aiWorkspace)
        .sort((a, b) => Number(a.kind === "ai_output") - Number(b.kind === "ai_output"));
    await ImportJob_1.ImportJob.updateOne({ _id: id }, {
        "totals.found": raw.length,
        "totals.invalid": invalid,
        "totals.duplicates": duplicates,
        "totals.processed": invalid + duplicates,
        importErrors: errors,
    });
    let collectionsFull = false;
    const cap = plans_1.PLANS[await (0, entitlements_1.planFor)(user)].collectionCap;
    const projects = features.aiWorkspace ? (0, extras_1.projectDetails)(backup.collections) : new Map();
    const resolve = await collectionResolver(user._id, cap, () => (collectionsFull = true), projects);
    // A project with nothing in it is still restored.
    for (const key of projects.keys())
        await resolve(projects.get(key).folder);
    const ids = new Map();
    for (let i = 0; i < rows.length; i += BATCH) {
        if (signal.aborted || !(await ImportJob_1.ImportJob.exists({ _id: id, status: "running" })))
            return;
        const batch = rows.slice(i, i + BATCH);
        const result = await importBatch(user, batch, resolve, ids);
        await ImportJob_1.ImportJob.updateOne({ _id: id }, {
            $inc: {
                "totals.processed": batch.length,
                "totals.imported": result.imported,
                "totals.duplicates": result.duplicates,
                "totals.overLimit": result.overLimit,
            },
        });
        if (result.imported)
            void (0, metadataBackfill_1.startMetadataBackfill)();
    }
    if (features.aiWorkspace && backup.prompts.length) {
        if (signal.aborted || !(await ImportJob_1.ImportJob.exists({ _id: id, status: "running" })))
            return;
        const prompts = await (0, extras_1.importPrompts)(user, backup.prompts, resolve);
        await ImportJob_1.ImportJob.updateOne({ _id: id }, { "totals.prompts": prompts.imported, ...(prompts.errors.length && { $push: { importErrors: { $each: prompts.errors } } }) });
    }
    const note = { row: 0, url: "", reason: "Collection limit reached: some links were put in a higher folder or Unsorted." };
    await finish(id, "done", collectionsFull ? { $push: { importErrors: note } } : {});
}
async function startImport(user, content, format, fileName) {
    let job;
    try {
        job = await ImportJob_1.ImportJob.create({ userId: user._id, source: format, fileName });
    }
    catch (err) {
        if (err.code === 11000)
            throw new errors_1.AppError(409, "An import is already running");
        throw err;
    }
    const id = job._id;
    const fail = async (error) => {
        const expected = error instanceof errors_1.AppError;
        if (!expected)
            console.error("[import] failed", error);
        const reason = expected ? error.message : "The import stopped unexpectedly";
        await finish(id, "failed", { $push: { importErrors: { row: 0, url: "", reason } } });
    };
    if (!exports.importQueue.push(String(id), (signal) => run(id, user, content, format, signal), fail)) {
        await job.deleteOne();
        throw new errors_1.AppError(503, "Too many imports are waiting. Try again in a few minutes.");
    }
    return job;
}
/** Uploaded files are held in memory, so unfinished imports cannot continue after a restart. */
async function failInterruptedImports() {
    const reason = "The server restarted. Upload the file again; links already saved are skipped.";
    await ImportJob_1.ImportJob.updateMany({ active: true }, { status: "failed", active: false, finishedAt: new Date(), $push: { importErrors: { row: 0, url: "", reason } } });
}
