import { Link } from "../models/Link";
import { fetchMetadata } from "./metadata";

/** One page at a time with a pause, so an import never turns into a burst of requests. */
export const metadataRate = { intervalMs: 1_000 };

let running: Promise<void> | null = null;
let again = false;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, metadataRate.intervalMs).unref());

async function drain() {
  for (;;) {
    // Claimed before fetching: a page that fails is not retried.
    const link = await Link.findOneAndUpdate(
      { metadataPending: true },
      { $unset: { metadataPending: 1 } },
      { timestamps: false },
    );
    if (!link) return;
    try {
      const found = await fetchMetadata(link.url);
      // Read again: only empty fields are filled, so nothing the user or the file gave is replaced.
      const current = await Link.findOne({ _id: link._id, url: link.url });
      if (current) {
        if (current.title === current.url.slice(0, 300) && found.title) current.title = found.title;
        current.description ||= found.description;
        current.faviconUrl ||= found.faviconUrl;
        current.previewImage ||= found.previewImage;
        await current.save();
      }
    } catch {
      // Unreachable pages keep what the import file said.
    }
    await pause();
  }
}

/** The list of work is in the database, so it survives a restart. */
export function startMetadataBackfill(): Promise<void> {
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
