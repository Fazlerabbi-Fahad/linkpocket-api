"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseWebUrl = parseWebUrl;
exports.normalizeUrl = normalizeUrl;
const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)$/i;
/** Parses user input into an http(s) URL, adding https:// when no scheme is given. */
function parseWebUrl(input) {
    const trimmed = input.trim();
    const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed);
    try {
        const url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
        if (url.protocol !== "http:" && url.protocol !== "https:")
            return null;
        // Credentials in a URL would be stored in plain text and sent by the fetcher.
        if (url.username || url.password)
            return null;
        return url;
    }
    catch {
        return null;
    }
}
/** The form used to detect duplicates. The link the user saved is stored separately. */
function normalizeUrl(input) {
    const url = new URL(input);
    url.hostname = url.hostname.replace(/\.$/, "");
    for (const key of [...url.searchParams.keys()]) {
        if (TRACKING_PARAMS.test(key))
            url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    // Fragments only point inside a page, except for hash-routed apps (#/ and #!).
    if (!/^#[/!]/.test(url.hash))
        url.hash = "";
    return url.href;
}
