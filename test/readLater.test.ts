import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { Article } from "../src/models/Article";
import { extractionQueue, resumePendingExtractions } from "../src/services/extraction";
import { fetchPage } from "../src/services/safeFetch";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({
  fetchMetadata: vi.fn().mockResolvedValue({ title: "t", description: "", faviconUrl: "", previewImage: "" }),
}));
vi.mock("../src/services/safeFetch", () => ({ fetchPage: vi.fn() }));
const fetchMock = vi.mocked(fetchPage);

const html = (count: number) =>
  `<html><body><article><h1>T</h1><p>${"word ".repeat(count)}</p><script>alert(1)</script></article></body></html>`;

/** The word count is taken from the URL, so tests can control reading time. */
const serve = async (url: string) => ({ html: html(Number(new URL(url).searchParams.get("words") ?? 100)), url: new URL(url) });

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  await Article.deleteMany();
  fetchMock.mockReset().mockImplementation(serve);
});
afterEach(() => extractionQueue.onIdle());

type User = Awaited<ReturnType<typeof signIn>>;
let n = 0;

async function save(user: User, extra: object = {}, count = 100) {
  const res = await user.post("/api/links", { url: `https://example.com/${++n}?words=${count}`, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.link;
}

const reader = async (user: User, id: string) => (await user.get(`/api/links/${id}/reader`)).body;
const queue = async (user: User, query = "") => (await user.get(`/api/read-later?${query}`)).body;
const ids = async (user: User, query = "") => (await queue(user, query)).items.map((i: { id: string }) => i.id);
const put = (user: User, id: string) =>
  request(app).put(`/api/links/${id}/read-later`).set("Cookie", user.cookie);
const remove = (user: User, id: string) => user.delete(`/api/links/${id}/read-later`);
const progress = (user: User, id: string, value: unknown) => user.patch(`/api/links/${id}/progress`, { progress: value });

describe("access", () => {
  it("requires authentication", async () => {
    const id = "a".repeat(24);
    for (const [method, path] of [
      ["get", "/api/read-later"],
      ["put", `/api/links/${id}/read-later`],
      ["delete", `/api/links/${id}/read-later`],
      ["get", `/api/links/${id}/reader`],
      ["post", `/api/links/${id}/extract`],
      ["patch", `/api/links/${id}/progress`],
    ] as const) {
      expect((await request(app)[method](path)).status, `${method} ${path}`).toBe(401);
    }
  });

  it("keeps one user's articles and queue away from another", async () => {
    const alice = await signIn("pro");
    const bob = await signIn("pro");
    const link = await save(alice, { readLater: true });
    await extractionQueue.onIdle();
    fetchMock.mockClear();

    expect((await put(bob, link.id)).status).toBe(404);
    expect((await remove(bob, link.id)).status).toBe(404);
    expect((await bob.get(`/api/links/${link.id}/reader`)).status).toBe(404);
    expect((await bob.post(`/api/links/${link.id}/extract`)).status).toBe(404);
    expect((await progress(bob, link.id, 100)).status).toBe(404);
    await bob.post("/api/links/bulk-delete", { linkIds: [link.id] });
    expect(await queue(bob)).toMatchObject({ items: [], total: 0, unreadCount: 0 });

    expect(fetchMock).not.toHaveBeenCalled();
    const mine = await reader(alice, link.id);
    expect(mine.article.status).toBe("ok");
    expect(mine.link).toMatchObject({ readLater: true, readProgress: 0, status: "unread" });
  });
});

describe("extraction", () => {
  it("does not delay saving, and runs in the background", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (url) => (await held, serve(url)));

    const user = await signIn("pro");
    const link = await save(user, { readLater: true });
    expect((await reader(user, link.id)).article).toMatchObject({ status: "pending", contentHtml: "" });
    release();
    await extractionQueue.onIdle();
    const { article } = await reader(user, link.id);
    expect(article).toMatchObject({ status: "ok", readingTimeMinutes: 1 });
    expect(article.contentHtml).toContain("word");
    expect(article.contentHtml).not.toContain("script");
    expect(article).not.toHaveProperty("textContent");
  });

  it("happens only for read-later links, or on demand", async () => {
    const user = await signIn("pro");
    const link = await save(user);
    await extractionQueue.onIdle();
    expect((await reader(user, link.id)).article).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const res = await user.post(`/api/links/${link.id}/extract`);
    expect(res.status).toBe(202);
    expect(res.body.article.status).toBe("pending");
    await extractionQueue.onIdle();
    expect((await reader(user, link.id)).article.status).toBe("ok");
  });

  it("starts when added to read-later and reuses the copy afterwards", async () => {
    const user = await signIn("pro");
    const link = await save(user);
    expect((await put(user, link.id)).body.link.readLater).toBe(true);
    await extractionQueue.onIdle();
    expect((await remove(user, link.id)).body.link.readLater).toBe(false);
    await put(user, link.id);
    await extractionQueue.onIdle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("records failures, and keeps earlier content when a refresh fails", async () => {
    const user = await signIn("pro");
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    const link = await save(user, { readLater: true });
    await extractionQueue.onIdle();
    expect((await reader(user, link.id)).article).toMatchObject({ status: "failed", contentHtml: "" });

    await user.post(`/api/links/${link.id}/extract`);
    await extractionQueue.onIdle();
    fetchMock.mockRejectedValueOnce(new Error("gone"));
    await user.post(`/api/links/${link.id}/extract`);
    await extractionQueue.onIdle();
    const { article } = await reader(user, link.id);
    expect(article.status).toBe("failed");
    expect(article.contentHtml).toContain("word");
  });

  it("resumes work left pending by a restart", async () => {
    const user = await signIn("pro");
    const link = await save(user);
    await Article.create({ linkId: link.id, userId: user.user._id, extractStatus: "pending" });
    await resumePendingExtractions();
    await extractionQueue.onIdle();
    expect((await Article.findOne({ linkId: link.id }))!.extractStatus).toBe("ok");
  });

  it("drops the article when the link is deleted or its URL changes", async () => {
    const user = await signIn("pro");
    const one = await save(user, { readLater: true });
    const two = await save(user, { readLater: true });
    const three = await save(user, { readLater: true });
    await extractionQueue.onIdle();

    await user.delete(`/api/links/${one.id}`);
    await user.post("/api/links/bulk-delete", { linkIds: [two.id] });
    expect(await Article.countDocuments()).toBe(1);

    await user.patch(`/api/links/${three.id}`, { url: "https://example.com/new?words=600" });
    await extractionQueue.onIdle();
    expect((await reader(user, three.id)).article.readingTimeMinutes).toBe(3);
  });

  it("does not bring back an article for a link deleted mid-fetch", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (url) => (await held, serve(url)));
    const user = await signIn("pro");
    const link = await save(user, { readLater: true });
    await user.delete(`/api/links/${link.id}`);
    release();
    await extractionQueue.onIdle();
    expect(await Article.countDocuments()).toBe(0);
  });
});

describe("progress", () => {
  it("is stored and marks the link read from 95%", async () => {
    const user = await signIn("pro");
    const link = await save(user, { readLater: true });
    const partial = (await progress(user, link.id, 94)).body.link;
    expect(partial).toMatchObject({ readProgress: 94, status: "unread" });
    expect(partial.lastReadAt).not.toBeNull();
    expect((await progress(user, link.id, 95)).body.link.status).toBe("read");
    // Scrolling back up does not make it unread again.
    expect((await progress(user, link.id, 10)).body.link).toMatchObject({ readProgress: 10, status: "read" });
  });

  it("restarts when marked unread, and leaves archived links archived", async () => {
    const user = await signIn("pro");
    const link = await save(user);
    await progress(user, link.id, 100);
    const unread = await user.patch(`/api/links/${link.id}/status`, { status: "unread" });
    expect(unread.body.link).toMatchObject({ status: "unread", readProgress: 0 });
    await user.patch(`/api/links/${link.id}/status`, { status: "archived" });
    expect((await progress(user, link.id, 100)).body.link.status).toBe("archived");
  });

  it("rejects invalid values", async () => {
    const user = await signIn("pro");
    const link = await save(user);
    for (const value of [-1, 101, 50.5, "50", null, undefined]) {
      expect((await progress(user, link.id, value)).status, String(value)).toBe(400);
    }
  });
});

describe("queue", () => {
  it("shows unread first, sorted by date or reading time", async () => {
    const user = await signIn("pro");
    const long = await save(user, { readLater: true }, 2000);
    const short = await save(user, { readLater: true }, 100);
    const medium = await save(user, { readLater: true }, 700);
    const done = await save(user, { readLater: true }, 50);
    const archived = await save(user, { readLater: true });
    await save(user);
    await extractionQueue.onIdle();
    await progress(user, done.id, 100);
    await user.patch(`/api/links/${archived.id}/status`, { status: "archived" });

    expect(await ids(user)).toEqual([medium.id, short.id, long.id, done.id]);
    expect(await ids(user, "order=asc")).toEqual([long.id, short.id, medium.id, done.id]);
    expect(await ids(user, "sort=time")).toEqual([short.id, medium.id, long.id, done.id]);
    expect(await ids(user, "sort=time&order=desc")).toEqual([long.id, medium.id, short.id, done.id]);

    const page = await queue(user, "page=2&limit=3");
    expect(page).toMatchObject({ page: 2, total: 4, totalPages: 2, unreadCount: 3 });
    expect(page.items[0]).toMatchObject({ id: done.id, status: "read", extractStatus: "ok", readingTimeMinutes: 1 });
    expect(page.items[0]).not.toHaveProperty("contentHtml");
  });

  it("rejects bad parameters", async () => {
    const user = await signIn("pro");
    for (const query of ["sort=title", "order=up", "page=0", "limit=500"]) {
      expect((await user.get(`/api/read-later?${query}`)).status, query).toBe(400);
    }
  });
});
