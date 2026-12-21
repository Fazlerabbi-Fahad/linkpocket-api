import { Parser } from "htmlparser2";
import { fetchPage, type FetchOptions } from "./safeFetch";

export { BlockedAddressError, isPublicAddress, type FetchOptions } from "./safeFetch";

export type Metadata = { title: string; description: string; faviconUrl: string; previewImage: string };

/** The metadata is near the top of a page. */
const MAX_BYTES = 512 * 1024;

const clean = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

/** Resolves a URL found in the page, keeping only http(s) results. */
function webUrl(value: string | undefined, base: URL): string {
  if (!value) return "";
  try {
    const url = new URL(value.trim(), base);
    const ok = (url.protocol === "http:" || url.protocol === "https:") && url.href.length <= 2048;
    return ok ? url.href : "";
  } catch {
    return "";
  }
}

export function parseMetadata(html: string, pageUrl: URL): Metadata {
  const meta: Record<string, string> = {};
  let title = "";
  let titleDone = false;
  let inTitle = false;
  let icon = "";
  let appleIcon = "";

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (name === "title" && !titleDone) inTitle = true;
        if (name === "meta") {
          const key = (attributes.property ?? attributes.name)?.toLowerCase();
          if (key && attributes.content) meta[key] ??= attributes.content;
        }
        if (name === "link" && attributes.href) {
          const rel = (attributes.rel ?? "").toLowerCase().split(/\s+/);
          if (rel.includes("icon")) icon ||= attributes.href;
          if (rel.includes("apple-touch-icon")) appleIcon ||= attributes.href;
        }
      },
      ontext(text) {
        if (inTitle) title += text;
      },
      onclosetag(name) {
        // Only the first <title> counts; inline SVGs have their own.
        if (name === "title" && inTitle) {
          inTitle = false;
          titleDone = true;
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();

  return {
    title: clean(meta["og:title"] || title, 300),
    description: clean(meta["og:description"] || meta.description || "", 1000),
    faviconUrl: webUrl(icon || appleIcon || "/favicon.ico", pageUrl),
    previewImage: webUrl(meta["og:image"] || meta["twitter:image"], pageUrl),
  };
}

/** Throws on any failure; the caller saves the link without metadata. */
export async function fetchMetadata(input: string, options: FetchOptions = {}): Promise<Metadata> {
  const { html, url } = await fetchPage(input, { ...options, maxBytes: MAX_BYTES });
  return parseMetadata(html, url);
}
