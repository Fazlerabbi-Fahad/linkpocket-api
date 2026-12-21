"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BlockedAddressError = void 0;
exports.isPublicAddress = isPublicAddress;
exports.fetchPage = fetchPage;
const node_dns_1 = __importDefault(require("node:dns"));
const node_http_1 = __importDefault(require("node:http"));
const node_https_1 = __importDefault(require("node:https"));
const node_net_1 = __importDefault(require("node:net"));
const node_zlib_1 = __importDefault(require("node:zlib"));
const ipaddr_js_1 = __importDefault(require("ipaddr.js"));
const MAX_REDIRECTS = 5;
/** True only for addresses on the public internet. */
function isPublicAddress(address) {
    if (!ipaddr_js_1.default.isValid(address))
        return false;
    // process() unwraps IPv4-mapped IPv6 such as ::ffff:127.0.0.1.
    const ip = ipaddr_js_1.default.process(address);
    if (ip.range() !== "unicast")
        return false;
    // The only globally routable IPv6 block; excludes forms like ::127.0.0.1.
    return !(ip instanceof ipaddr_js_1.default.IPv6) || ip.match(ipaddr_js_1.default.IPv6.parseCIDR("2000::/3"));
}
class BlockedAddressError extends Error {
    constructor(target) {
        super(`Refusing to fetch ${target}`);
        this.name = "BlockedAddressError";
    }
}
exports.BlockedAddressError = BlockedAddressError;
/**
 * Resolves and checks in one step, and the socket connects to exactly what was checked,
 * so a hostname cannot resolve to a public address first and a private one afterwards.
 */
const safeLookup = (isAllowed) => (hostname, options, callback) => {
    node_dns_1.default.lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error)
            return callback(error, "", 4);
        if (!addresses.length || !addresses.every((a) => isAllowed(a.address))) {
            return callback(new BlockedAddressError(hostname), "", 4);
        }
        if (options.all)
            return callback(null, addresses);
        callback(null, addresses[0].address, addresses[0].family);
    });
};
function request(url, signal, options) {
    const isAllowed = options.isAllowedAddress ?? isPublicAddress;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "http:" && url.protocol !== "https:")
        throw new BlockedAddressError(url.protocol);
    // url.port is empty for the default port of the scheme.
    if (url.port && !options.allowAnyPort)
        throw new BlockedAddressError(`port ${url.port}`);
    // IP literals skip DNS, so they are checked here.
    if (node_net_1.default.isIP(host) && !isAllowed(host))
        throw new BlockedAddressError(host);
    const client = url.protocol === "https:" ? node_https_1.default : node_http_1.default;
    return new Promise((resolve, reject) => {
        client
            .get(url, {
            agent: false,
            signal,
            lookup: safeLookup(isAllowed),
            headers: {
                "User-Agent": "Mozilla/5.0 (compatible; LinkPocketBot/1.0)",
                Accept: "text/html,application/xhtml+xml",
                "Accept-Encoding": "gzip, deflate, br",
            },
        }, resolve)
            .on("error", reject);
    });
}
/** Reads at most maxBytes of the (decompressed) body. */
async function readBody(res, maxBytes) {
    const encoding = res.headers["content-encoding"];
    const decoder = encoding === "gzip" || encoding === "deflate"
        ? node_zlib_1.default.createUnzip()
        : encoding === "br"
            ? node_zlib_1.default.createBrotliDecompress()
            : null;
    let stream = res;
    if (decoder) {
        res.on("error", (error) => decoder.destroy(error));
        stream = res.pipe(decoder);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
        chunks.push(chunk);
        size += chunk.length;
        if (size >= maxBytes)
            break;
    }
    return Buffer.concat(chunks).subarray(0, maxBytes);
}
function decodeHtml(body, contentType) {
    const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
        /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1] ??
        "utf-8";
    try {
        return new TextDecoder(charset).decode(body);
    }
    catch {
        return new TextDecoder().decode(body);
    }
}
/**
 * Fetches an HTML page from the public internet. Every server-side request for a
 * user-supplied URL must go through here.
 */
async function fetchPage(input, { maxBytes, timeoutMs = 5_000, ...options }) {
    // One deadline for the whole chain, redirects and body included.
    const signal = AbortSignal.timeout(timeoutMs);
    let url = new URL(input);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const res = await request(url, signal, options);
        try {
            const status = res.statusCode ?? 0;
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                // Every hop goes through the same checks as the first request.
                url = new URL(res.headers.location, url);
                continue;
            }
            if (status < 200 || status >= 300)
                throw new Error(`Page responded ${status}`);
            const contentType = res.headers["content-type"] ?? "";
            if (!/text\/html|application\/xhtml\+xml/i.test(contentType))
                throw new Error("Not an HTML page");
            return { html: decodeHtml(await readBody(res, maxBytes), contentType), url };
        }
        finally {
            res.destroy();
        }
    }
    throw new Error("Too many redirects");
}
