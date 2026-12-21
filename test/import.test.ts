import { readFileSync } from "node:fs";
import path from "node:path";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { Collection } from "../src/models/Collection";
import { ImportJob } from "../src/models/ImportJob";
import { Link } from "../src/models/Link";
import { failInterruptedImports, importQueue } from "../src/services/import/job";
import { detectFormat, parseFile } from "../src/services/import/parse";
import { validateRows } from "../src/services/import/rows";
import { fetchMetadata } from "../src/services/metadata";
import { metadataRate, startMetadataBackfill } from "../src/services/metadataBackfill";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({ fetchMetadata: vi.fn() }));
const fetchMock = vi.mocked(fetchMetadata);

const fixture = (name: string) => readFileSync(path.join(__dirname, "fixtures", name), "utf8");

async function parse(content: string) {
  const source = detectFormat(content);
  const raw = await parseFile(content, source);
  return { source, ...(await validateRows(raw)), found: raw.length };
}

const byUrl = async (name: string) =>
  Object.fromEntries((await parse(fixture(name))).rows.map((r) => [r.url.href, r]));

beforeAll(async () => {
  metadataRate.intervalMs = 0;
  await startDb();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  fetchMock.mockReset().mockRejectedValue(new Error("offline"));
});

const settle = async () => {
  await importQueue.onIdle();
  await startMetadataBackfill();
};
afterEach(settle);

type User = Awaited<ReturnType<typeof signIn>>;

const upload = (user: User, content: string | Buffer, filename = "links.csv", url = "/api/import") =>
  request(app)
    .post(url)
    .set("Cookie", user.cookie)
    .attach("file", Buffer.from(content as string), filename);

/** Uploads, waits for the job and returns its final state. */
async function importFile(user: User, content: string, filename?: string) {
  const res = await upload(user, content, filename);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await importQueue.onIdle();
  return (await user.get(`/api/import/${res.body.job.id}`)).body.job;
}

const csvOf = (count: number, prefix = "n") =>
  `url,title\n${Array.from({ length: count }, (_, i) => `https://${prefix}.test/${i},Link ${i}`).join("\n")}\n`;

describe("parsing", () => {
  it("reads Chrome and Edge folders, keeping one level of nesting", async () => {
    const result = await parse(fixture("chrome.html"));
    expect(result).toMatchObject({ source: "bookmarks", found: 8, invalid: 2, duplicates: 1 });
    const rows = await byUrl("chrome.html");
    expect(rows["https://toolbar.test/"]!.folder).toEqual([]);
    expect(rows["https://dev.test/?utm_source=x"]!).toMatchObject({ title: "Dev & tools", folder: ["Dev"] });
    expect(rows["https://react.test/"]!.folder).toEqual(["Dev", "React"]);
    expect(rows["https://hooks.test/"]!.folder).toEqual(["Dev", "React"]);
    expect(rows["https://after.test/"]!.folder).toEqual(["Dev"]);
    expect(rows["https://toolbar.test/"]!.addedAt).toEqual(new Date(1600000100 * 1000));
  });

  it("reads Firefox tags and notes", async () => {
    const rows = await byUrl("firefox.html");
    expect(Object.keys(rows)).toHaveLength(3);
    expect(rows["https://food.test/bread"]!).toMatchObject({
      folder: ["Recipes"],
      tags: ["baking", "bread"],
      notes: 'Use the "slow" method.\nSecond line.',
    });
    expect(rows["https://food.test/soup"]!.notes).toBe("");
    expect(rows["https://other.test/"]!.folder).toEqual([]);
  });

  it("reads Safari's layout", async () => {
    const rows = await byUrl("safari.html");
    expect(rows["https://apple.test/"]!.folder).toEqual([]);
    expect(rows["https://later.test/"]!.folder).toEqual(["Reading List"]);
  });

  it("reads Pocket HTML and Pocket CSV", async () => {
    expect((await parse(fixture("pocket.html"))).source).toBe("pocket");
    const rows = await byUrl("pocket.html");
    expect(rows["https://unread.test/a"]!).toMatchObject({ tags: ["tech", "long reads"], status: "unread" });
    expect(rows["https://read.test/b"]!).toMatchObject({ status: "read", addedAt: new Date(1500000100 * 1000) });

    const csv = await parse("title,url,time_added,tags,status\nT,https://p.test,1500000000,a|b,archive\n");
    expect(csv.source).toBe("pocket");
    expect(csv.rows[0]!).toMatchObject({ tags: ["a", "b"], status: "read" });
  });

  it("reads Raindrop CSV", async () => {
    expect((await parse(fixture("raindrop.csv"))).source).toBe("raindrop");
    const rows = await byUrl("raindrop.csv");
    expect(rows["https://rain.test/1"]!).toMatchObject({
      title: "A title, with comma",
      notes: "My note",
      description: "An excerpt",
      folder: ["Design", "Fonts"],
      tags: ["type", "ui"],
      favorite: true,
      cover: "https://rain.test/cover.png",
      addedAt: new Date("2021-03-04T10:00:00.000Z"),
    });
    expect(rows["https://rain.test/2"]!.folder).toEqual([]);
  });

  it("reads a generic CSV and rejects bad addresses", async () => {
    const result = await parse(fixture("generic.csv"));
    expect(result).toMatchObject({ source: "csv", found: 6, invalid: 3, duplicates: 1 });
    expect(result.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(result.rows.map((r) => r.url.href)).toEqual(["https://one.test/", "https://example.org/page"]);
    expect(result.rows[0]!).toMatchObject({ notes: "A note over\ntwo lines", folder: ["Work", "Reports"] });
  });

  it("copes with malformed HTML", async () => {
    const broken = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><H3>Open<DL><DT><A HREF="https://ok.test">Ok</A><DT><A HREF="https://cut.te';
    const result = await parse(broken);
    expect(result.rows.map((r) => r.url.href)).toEqual(["https://ok.test/"]);
  });

  it("parses a large file in pieces without losing rows", async () => {
    const result = await parse(csvOf(5000));
    expect(result.rows).toHaveLength(5000);
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>${Array.from({ length: 3000 }, (_, i) => `<DT><A HREF="https://h.test/${i}">${"é".repeat(40)}</A>\n`).join("")}</DL>`;
    expect((await parse(html)).rows).toHaveLength(3000);
  });
});

describe("upload", () => {
  it("requires authentication", async () => {
    for (const [method, url] of [
      ["post", "/api/import"],
      ["post", "/api/import/preview"],
      ["get", "/api/import"],
      ["get", `/api/import/${"a".repeat(24)}`],
      ["post", `/api/import/${"a".repeat(24)}/cancel`],
      ["get", "/api/export?format=json"],
    ] as const) {
      expect((await request(app)[method](url)).status, url).toBe(401);
    }
  });

  it.each([
    ["a disallowed type", "url\nhttps://a.test\n", "links.exe", 415],
    ["unrecognised content", "just some words", "links.csv", 400],
    ["a binary file", Buffer.from([80, 75, 3, 4, 0, 0]), "links.csv", 400],
    ["an HTML page that is not bookmarks", "<html><body><p>Hello</p></body></html>", "a.html", 400],
    ["a file over 10 MB", Buffer.alloc(10 * 1024 * 1024 + 1, "a"), "big.csv", 413],
  ])("rejects %s", async (_name, content, filename, status) => {
    const user = await signIn();
    for (const url of ["/api/import", "/api/import/preview"]) {
      const res = await upload(user, content, filename, url);
      expect(res.status, JSON.stringify(res.body)).toBe(status);
    }
    expect(await ImportJob.countDocuments()).toBe(0);
  });

  it("rejects a request without a file", async () => {
    const user = await signIn();
    expect((await user.post("/api/import", {})).status).toBe(400);
  });

  it("reports a CSV with broken quoting", async () => {
    const user = await signIn();
    const broken = 'url,title\nhttps://a.test,"never closed\n';
    expect((await upload(user, broken, "a.csv", "/api/import/preview")).status).toBe(400);
    const job = await importFile(user, broken);
    expect(job.status).toBe("failed");
    expect(job.errors[0].reason).toContain("malformed");
  });

  it("previews without saving anything", async () => {
    const user = await signIn();
    const res = await upload(user, fixture("chrome.html"), "b.html", "/api/import/preview");
    expect(res.body).toMatchObject({ source: "bookmarks", found: 8, links: 5, collections: 2, invalid: 2, duplicates: 1, room: 100 });
    expect(await Link.countDocuments()).toBe(0);
    expect(await Collection.countDocuments()).toBe(0);
  });
});

describe("import job", () => {
  it("creates links and collections, keeping dates, tags and notes", async () => {
    const user = await signIn();
    const job = await importFile(user, fixture("chrome.html"), "b.html");
    expect(job).toMatchObject({
      status: "done",
      totals: { found: 8, processed: 8, imported: 5, duplicates: 1, invalid: 2, overLimit: 0 },
    });

    const collections = await Collection.find({ userId: user.user._id });
    const dev = collections.find((c) => c.name === "Dev")!;
    const react = collections.find((c) => c.name === "React")!;
    expect(collections.map((c) => c.name).sort()).toEqual(["Dev", "React", "Unsorted"]);
    expect(String(react.parentId)).toBe(dev.id);

    const link = (await Link.findOne({ url: "https://dev.test/?utm_source=x" }))!;
    expect(link.normalizedUrl).toBe("https://dev.test/");
    expect(link.createdAt).toEqual(new Date(1600000200 * 1000));
    expect(String(link.collectionId)).toBe(dev.id);

    await importFile(user, fixture("firefox.html"), "f.html");
    const bread = (await Link.findOne({ url: "https://food.test/bread" }))!;
    expect(bread.tags).toEqual(["baking", "bread"]);
    expect(bread.notes).toContain("Second line.");
  });

  it("skips duplicates, both saved earlier and repeated in the file", async () => {
    const user = await signIn();
    await importFile(user, fixture("chrome.html"), "b.html");
    const again = await importFile(user, fixture("chrome.html"), "b.html");
    expect(again.totals).toMatchObject({ imported: 0, duplicates: 6, invalid: 2 });
    expect(await Link.countDocuments()).toBe(5);
    expect(await Collection.countDocuments()).toBe(3);
  });

  it("stops at the plan cap and reports the rest", async () => {
    const user = await signIn("free");
    await importFile(user, csvOf(90, "first"));
    const job = await importFile(user, `${csvOf(250, "second")}https://first.test/1,dup\n`);
    expect(job).toMatchObject({ status: "done", totals: { imported: 10, overLimit: 240, duplicates: 1 } });
    expect(await Link.countDocuments({ userId: user.user._id })).toBe(100);
  });

  it("has no cap on the pro plan", async () => {
    const user = await signIn("pro");
    const job = await importFile(user, csvOf(450));
    expect(job.totals).toMatchObject({ imported: 450, overLimit: 0, processed: 450 });
  });

  it("does not create collections for links that do not fit", async () => {
    const user = await signIn("free");
    await importFile(user, csvOf(100));
    await importFile(user, "url,collection\nhttps://extra.test,Extra\n");
    expect(await Collection.countDocuments({ name: "Extra" })).toBe(0);
  });

  it("can be cancelled while running, keeping what was imported", async () => {
    const user = await signIn("pro");
    const insert = Link.insertMany.bind(Link);
    let cancel!: () => Promise<unknown>;
    const spy = vi.spyOn(Link, "insertMany").mockImplementationOnce((async (...args: Parameters<typeof insert>) => {
      const result = await insert(...args);
      await cancel();
      return result;
    }) as never);

    let release!: () => void;
    importQueue.push("hold", () => new Promise<void>((resolve) => (release = resolve)), () => {});
    const id = (await upload(user, csvOf(450))).body.job.id;
    cancel = async () => expect((await user.post(`/api/import/${id}/cancel`)).status).toBe(200);
    release();
    await importQueue.onIdle();
    spy.mockRestore();

    const { job } = (await user.get(`/api/import/${id}`)).body;
    expect(job).toMatchObject({ status: "cancelled", totals: { imported: 200, processed: 200 } });
    expect(await Link.countDocuments()).toBe(200);
    expect((await user.post(`/api/import/${id}/cancel`)).status).toBe(409);
  });

  it("allows one import at a time, and a waiting one can be cancelled", async () => {
    const user = await signIn();
    let release!: () => void;
    importQueue.push("hold", () => new Promise<void>((resolve) => (release = resolve)), () => {});
    const first = await upload(user, csvOf(3));
    expect(first.body.job.status).toBe("pending");
    expect((await upload(user, csvOf(3))).status).toBe(409);
    await user.post(`/api/import/${first.body.job.id}/cancel`);
    release();
    await importQueue.onIdle();
    expect(await Link.countDocuments()).toBe(0);
    expect((await importFile(user, csvOf(3))).totals.imported).toBe(3);
  });

  it("marks imports interrupted by a restart as failed", async () => {
    const user = await signIn();
    await ImportJob.create({ userId: user.user._id, source: "csv", status: "running" });
    await failInterruptedImports();
    const { items } = (await user.get("/api/import")).body;
    expect(items[0]).toMatchObject({ status: "failed" });
    expect(items[0].errors[0].reason).toContain("restarted");
  });

  it("keeps each user's imports private", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const job = await importFile(alice, csvOf(2));
    expect((await bob.get(`/api/import/${job.id}`)).status).toBe(404);
    expect((await bob.post(`/api/import/${job.id}/cancel`)).status).toBe(404);
    expect((await bob.get("/api/import")).body.items).toEqual([]);
    // The same addresses are not duplicates for someone else.
    expect((await importFile(bob, csvOf(2))).totals.imported).toBe(2);
  });

  it("fills in missing page details afterwards without overwriting the file's", async () => {
    fetchMock.mockResolvedValue({ title: "Fetched", description: "From page", faviconUrl: "https://i.test/f.ico", previewImage: "" });
    const user = await signIn();
    await importFile(user, "url,title\nhttps://named.test,Mine\nhttps://unnamed.test,\n");
    await startMetadataBackfill();

    expect((await Link.findOne({ url: "https://named.test/" }))!).toMatchObject({ title: "Mine", description: "From page" });
    expect((await Link.findOne({ url: "https://unnamed.test/" }))!.title).toBe("Fetched");
    expect(await Link.countDocuments({ metadataPending: true })).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("export", () => {
  const download = async (user: User, format: string) => {
    const res = await user.get(`/api/export?format=${format}`).buffer(true).parse((response, done) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => done(null, text));
    });
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(new RegExp(`attachment; filename="linkpocket-.*\\.${format}"`));
    return res.body as string;
  };

  const source = [
    "url,title,tags,notes,collection,status,favorite",
    'https://a.test/?q=1&r=2,"Quotes ""and"" <tags>","x,y","line one',
    'line two",Work / Deep,read,true',
    "https://b.test,=HYPERLINK(1),,,,,",
    "",
  ].join("\n");

  it.each(["html", "csv"])("round-trips through %s", async (format) => {
    const alice = await signIn();
    await importFile(alice, source);
    const file = await download(alice, format);

    const bob = await signIn();
    await importFile(bob, file, `e.${format}`);
    const links = await Link.find({ userId: bob.user._id }).sort({ url: 1 });
    expect(links.map((l) => l.url)).toEqual(["https://a.test/?q=1&r=2", "https://b.test/"]);
    expect(links[0]!).toMatchObject({ title: 'Quotes "and" <tags>', notes: "line one\nline two", tags: ["x", "y"] });
    expect(links[1]!.title).toBe("=HYPERLINK(1)");
    const deep = (await Collection.findById(links[0]!.collectionId))!;
    expect(deep.name).toBe("Deep");
    expect((await Collection.findById(deep.parentId))!.name).toBe("Work");
    if (format === "csv") expect(links[0]!).toMatchObject({ status: "read", isFavorite: true });
  });

  it("writes JSON, guards spreadsheet formulas and only includes your own links", async () => {
    const alice = await signIn();
    const bob = await signIn();
    await importFile(alice, source);
    await importFile(bob, csvOf(1, "bob"));

    const json = JSON.parse(await download(alice, "json"));
    expect(json.links).toHaveLength(2);
    expect(json.links.find((l: { url: string }) => l.url.includes("a.test")).collection).toBe("Work / Deep");
    expect(await download(alice, "csv")).toContain(`"'=HYPERLINK(1)"`);
    expect(await download(alice, "html")).not.toContain("bob.test");
    expect(JSON.parse(await download(await signIn(), "json")).links).toEqual([]);
  });

  it("rejects an unknown format", async () => {
    const user = await signIn();
    expect((await user.get("/api/export?format=xml")).status).toBe(400);
    expect((await user.get("/api/export")).status).toBe(400);
  });
});
