import http from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BlockedAddressError, fetchMetadata, isPublicAddress, type FetchOptions } from "../src/services/metadata";
import { normalizeUrl, parseWebUrl } from "../src/utils/url";

const PAGE = `<html><head>
  <title>Plain title</title>
  <meta property="og:title" content="Tom &amp; Jerry">
  <meta name="description" content="  A   description ">
  <meta property="og:image" content="/og.png">
  <link rel="shortcut icon" href="icons/fav.ico">
</head><body><svg><title>not me</title></svg></body></html>`;

let server: http.Server;
let base: string;
// Lets the fetcher reach the test server, and nothing else private.
const local: FetchOptions = { allowAnyPort: true, isAllowedAddress: (ip) => ip === "127.0.0.1" };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const html = { "Content-Type": "text/html; charset=utf-8" };
    if (req.url === "/page") res.writeHead(200, html).end(PAGE);
    else if (req.url === "/gzip") res.writeHead(200, { ...html, "Content-Encoding": "gzip" }).end(zlib.gzipSync(PAGE));
    else if (req.url === "/big") res.writeHead(200, html).end("<title>Big</title>" + "x".repeat(2_000_000));
    else if (req.url === "/redirect") res.writeHead(302, { Location: "/page" }).end();
    else if (req.url === "/to-private") res.writeHead(302, { Location: "http://169.254.169.254/latest/" }).end();
    else if (req.url === "/to-file") res.writeHead(302, { Location: "file:///etc/passwd" }).end();
    else if (req.url === "/loop") res.writeHead(302, { Location: "/loop" }).end();
    else if (req.url === "/json") res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    else if (req.url === "/slow") return;
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("SSRF protection", () => {
  it.each([
    "127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1",
    "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
    "::127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "not-an-ip",
  ])("treats %s as not public", (ip) => expect(isPublicAddress(ip)).toBe(false));

  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("treats %s as public", (ip) =>
    expect(isPublicAddress(ip)).toBe(true),
  );

  it.each([
    "http://127.0.0.1/",
    "http://localhost/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://[::1]/",
    "http://[::ffff:192.168.0.1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://example.com:27017/",
    "ftp://example.com/",
  ])("refuses %s", async (url) => {
    await expect(fetchMetadata(url)).rejects.toThrow(BlockedAddressError);
  });

  it("checks every redirect hop", async () => {
    await expect(fetchMetadata(`${base}/to-private`, local)).rejects.toThrow(BlockedAddressError);
    await expect(fetchMetadata(`${base}/to-file`, local)).rejects.toThrow(BlockedAddressError);
  });
});

describe("fetching", () => {
  it.each(["/page", "/gzip", "/redirect"])("reads metadata from %s", async (path) => {
    expect(await fetchMetadata(base + path, local)).toEqual({
      title: "Tom & Jerry",
      description: "A description",
      faviconUrl: `${base}/icons/fav.ico`,
      previewImage: `${base}/og.png`,
    });
  });

  it("reads only the start of a large page", async () => {
    expect((await fetchMetadata(`${base}/big`, local)).title).toBe("Big");
  });

  it.each(["/json", "/missing", "/loop"])("fails on %s", async (path) => {
    await expect(fetchMetadata(base + path, local)).rejects.toThrow();
  });

  it("gives up after the timeout", async () => {
    await expect(fetchMetadata(`${base}/slow`, { ...local, timeoutMs: 200 })).rejects.toThrow();
  });
});

describe("URLs", () => {
  it("normalizes equivalent links and keeps distinct ones apart", () => {
    expect(normalizeUrl("HTTP://Example.com.:80/a/?z=1&fbclid=2#x")).toBe("http://example.com/a?z=1");
    expect(normalizeUrl("https://app.test/#/inbox")).toBe("https://app.test/#/inbox");
    expect(normalizeUrl("https://a.test/?id=1")).not.toBe(normalizeUrl("https://a.test/?id=2"));
  });

  it("accepts only web addresses", () => {
    expect(parseWebUrl("example.com:8080/x")?.href).toBe("https://example.com:8080/x");
    expect(parseWebUrl("mailto:a@b.com")).toBeNull();
    expect(parseWebUrl("data:text/html,x")).toBeNull();
  });
});
