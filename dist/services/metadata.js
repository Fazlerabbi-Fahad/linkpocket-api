"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPublicAddress = exports.BlockedAddressError = void 0;
exports.parseMetadata = parseMetadata;
exports.fetchMetadata = fetchMetadata;
const htmlparser2_1 = require("htmlparser2");
const safeFetch_1 = require("./safeFetch");
var safeFetch_2 = require("./safeFetch");
Object.defineProperty(exports, "BlockedAddressError", { enumerable: true, get: function () { return safeFetch_2.BlockedAddressError; } });
Object.defineProperty(exports, "isPublicAddress", { enumerable: true, get: function () { return safeFetch_2.isPublicAddress; } });
/** The metadata is near the top of a page. */
const MAX_BYTES = 512 * 1024;
const clean = (text, max) => text.replace(/\s+/g, " ").trim().slice(0, max);
/** Resolves a URL found in the page, keeping only http(s) results. */
function webUrl(value, base) {
    if (!value)
        return "";
    try {
        const url = new URL(value.trim(), base);
        const ok = (url.protocol === "http:" || url.protocol === "https:") && url.href.length <= 2048;
        return ok ? url.href : "";
    }
    catch {
        return "";
    }
}
function parseMetadata(html, pageUrl) {
    const meta = {};
    let title = "";
    let titleDone = false;
    let inTitle = false;
    let icon = "";
    let appleIcon = "";
    const parser = new htmlparser2_1.Parser({
        onopentag(name, attributes) {
            if (name === "title" && !titleDone)
                inTitle = true;
            if (name === "meta") {
                const key = (attributes.property ?? attributes.name)?.toLowerCase();
                if (key && attributes.content)
                    meta[key] ??= attributes.content;
            }
            if (name === "link" && attributes.href) {
                const rel = (attributes.rel ?? "").toLowerCase().split(/\s+/);
                if (rel.includes("icon"))
                    icon ||= attributes.href;
                if (rel.includes("apple-touch-icon"))
                    appleIcon ||= attributes.href;
            }
        },
        ontext(text) {
            if (inTitle)
                title += text;
        },
        onclosetag(name) {
            // Only the first <title> counts; inline SVGs have their own.
            if (name === "title" && inTitle) {
                inTitle = false;
                titleDone = true;
            }
        },
    }, { decodeEntities: true });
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
async function fetchMetadata(input, options = {}) {
    const { html, url } = await (0, safeFetch_1.fetchPage)(input, { ...options, maxBytes: MAX_BYTES });
    return parseMetadata(html, url);
}
