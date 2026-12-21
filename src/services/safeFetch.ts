import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net, { type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";
import ipaddr from "ipaddr.js";

export type FetchOptions = {
  timeoutMs?: number;
  /** Overridable so tests can reach a server on this machine. Never override in app code. */
  isAllowedAddress?: (address: string) => boolean;
  allowAnyPort?: boolean;
};

const MAX_REDIRECTS = 5;

/** True only for addresses on the public internet. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  // process() unwraps IPv4-mapped IPv6 such as ::ffff:127.0.0.1.
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast") return false;
  // The only globally routable IPv6 block; excludes forms like ::127.0.0.1.
  return !(ip instanceof ipaddr.IPv6) || ip.match(ipaddr.IPv6.parseCIDR("2000::/3"));
}

export class BlockedAddressError extends Error {
  constructor(target: string) {
    super(`Refusing to fetch ${target}`);
    this.name = "BlockedAddressError";
  }
}

/**
 * Resolves and checks in one step, and the socket connects to exactly what was checked,
 * so a hostname cannot resolve to a public address first and a private one afterwards.
 */
const safeLookup =
  (isAllowed: (address: string) => boolean): LookupFunction =>
  (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, "", 4);
      if (!addresses.length || !addresses.every((a) => isAllowed(a.address))) {
        return callback(new BlockedAddressError(hostname), "", 4);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };

function request(url: URL, signal: AbortSignal, options: FetchOptions): Promise<http.IncomingMessage> {
  const isAllowed = options.isAllowedAddress ?? isPublicAddress;
  const host = url.hostname.replace(/^\[|\]$/g, "");

  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedAddressError(url.protocol);
  // url.port is empty for the default port of the scheme.
  if (url.port && !options.allowAnyPort) throw new BlockedAddressError(`port ${url.port}`);
  // IP literals skip DNS, so they are checked here.
  if (net.isIP(host) && !isAllowed(host)) throw new BlockedAddressError(host);

  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    client
      .get(
        url,
        {
          agent: false,
          signal,
          lookup: safeLookup(isAllowed),
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; LinkPocketBot/1.0)",
            Accept: "text/html,application/xhtml+xml",
            "Accept-Encoding": "gzip, deflate, br",
          },
        },
        resolve,
      )
      .on("error", reject);
  });
}

/** Reads at most maxBytes of the (decompressed) body. */
async function readBody(res: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const encoding = res.headers["content-encoding"];
  const decoder =
    encoding === "gzip" || encoding === "deflate"
      ? zlib.createUnzip()
      : encoding === "br"
        ? zlib.createBrotliDecompress()
        : null;

  let stream: Readable = res;
  if (decoder) {
    res.on("error", (error) => decoder.destroy(error));
    stream = res.pipe(decoder);
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
    size += (chunk as Buffer).length;
    if (size >= maxBytes) break;
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

function decodeHtml(body: Buffer, contentType: string): string {
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/**
 * Fetches an HTML page from the public internet. Every server-side request for a
 * user-supplied URL must go through here.
 */
export async function fetchPage(
  input: string,
  { maxBytes, timeoutMs = 5_000, ...options }: FetchOptions & { maxBytes: number },
): Promise<{ html: string; url: URL }> {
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
      if (status < 200 || status >= 300) throw new Error(`Page responded ${status}`);
      const contentType = res.headers["content-type"] ?? "";
      if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) throw new Error("Not an HTML page");
      return { html: decodeHtml(await readBody(res, maxBytes), contentType), url };
    } finally {
      res.destroy();
    }
  }
  throw new Error("Too many redirects");
}
