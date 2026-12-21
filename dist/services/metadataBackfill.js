"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.metadataRate = void 0;
exports.startMetadataBackfill = startMetadataBackfill;
const Link_1 = require("../models/Link");
const metadata_1 = require("./metadata");
/** One page at a time with a pause, so an import never turns into a burst of requests. */
exports.metadataRate = { intervalMs: 1_000 };
let running = null;
let again = false;
const pause = () => new Promise((resolve) => setTimeout(resolve, exports.metadataRate.intervalMs).unref());
async function drain() {
    for (;;) {
        // Claimed before fetching: a page that fails is not retried.
        const link = await Link_1.Link.findOneAndUpdate({ metadataPending: true }, { $unset: { metadataPending: 1 } }, { timestamps: false });
        if (!link)
            return;
        try {
            const found = await (0, metadata_1.fetchMetadata)(link.url);
            // Read again: only empty fields are filled, so nothing the user or the file gave is replaced.
            const current = await Link_1.Link.findOne({ _id: link._id, url: link.url });
            if (current) {
                if (current.title === current.url.slice(0, 300) && found.title)
                    current.title = found.title;
                current.description ||= found.description;
                current.faviconUrl ||= found.faviconUrl;
                current.previewImage ||= found.previewImage;
                await current.save();
            }
        }
        catch {
            // Unreachable pages keep what the import file said.
        }
        await pause();
    }
}
/** The list of work is in the database, so it survives a restart. */
function startMetadataBackfill() {
    again = true;
    running ??= (async () => {
        while (again) {
            again = false;
            await drain();
        }
    })()
        .catch((error) => console.error("[metadata] backfill stopped", error))
        .finally(() => (running = null));
    return running;
}
