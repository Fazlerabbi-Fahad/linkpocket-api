import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { PLANS } from "../src/config/plans";
import { Link } from "../src/models/Link";
import { fetchMetadata } from "../src/services/metadata";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({ fetchMetadata: vi.fn() }));
const fetchMock = vi.mocked(fetchMetadata);

const METADATA = {
  title: "Example title",
  description: "About it",
  faviconUrl: "https://example.com/favicon.ico",
  previewImage: "https://example.com/og.png",
};

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  fetchMock.mockReset().mockResolvedValue(METADATA);
});

type User = Awaited<ReturnType<typeof signIn>>;

async function save(user: User, url: string, extra: object = {}) {
  const res = await user.post("/api/links", { url, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.link;
}

async function newCollection(user: User, name: string) {
  return (await user.post("/api/collections", { name })).body.collection;
}

/** Fills an account without going through the API. */
async function seed(user: User, count: number) {
  const { body } = await user.get("/api/collections");
  await Link.insertMany(
    Array.from({ length: count }, (_, i) => ({
      url: `https://seed.test/${i}`,
      normalizedUrl: `https://seed.test/${i}`,
      title: `Seed ${i}`,
      collectionId: body.items[0].id,
      userId: user.user._id,
    })),
  );
}

describe("access", () => {
  it("requires authentication on every link route", async () => {
    const id = "a".repeat(24);
    for (const [method, path] of [
      ["get", "/api/links"],
      ["post", "/api/links"],
      ["post", "/api/links/move"],
      ["get", `/api/links/${id}`],
      ["patch", `/api/links/${id}`],
      ["patch", `/api/links/${id}/favorite`],
      ["patch", `/api/links/${id}/status`],
      ["delete", `/api/links/${id}`],
    ] as const) {
      expect((await request(app)[method](path)).status, `${method} ${path}`).toBe(401);
    }
  });

  it("hides one user's links and collections from another", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const link = await save(alice, "https://example.com/a");
    const bobsCollection = await newCollection(bob, "Bob's");
    const bobsLink = await save(bob, "https://example.com/b");

    expect((await bob.get(`/api/links/${link.id}`)).status).toBe(404);
    expect((await bob.patch(`/api/links/${link.id}`, { title: "stolen" })).status).toBe(404);
    expect((await bob.patch(`/api/links/${link.id}/favorite`)).status).toBe(404);
    expect((await bob.patch(`/api/links/${link.id}/status`, { status: "read" })).status).toBe(404);
    expect((await bob.delete(`/api/links/${link.id}`)).status).toBe(404);
    expect((await bob.post("/api/links/move", { linkIds: [link.id], collectionId: bobsCollection.id })).body.moved).toBe(0);
    expect((await bob.get("/api/links")).body.total).toBe(1);
    // Nor can anyone put links into a collection that is not theirs.
    expect((await alice.post("/api/links", { url: "https://x.test", collectionId: bobsCollection.id })).status).toBe(404);
    expect((await alice.patch(`/api/links/${link.id}`, { collectionId: bobsCollection.id })).status).toBe(404);
    expect((await alice.post("/api/links/move", { linkIds: [link.id, bobsLink.id], collectionId: bobsCollection.id })).status).toBe(404);
    expect((await alice.get(`/api/links/${link.id}`)).body.link.title).toBe("Example title");
  });
});

describe("saving", () => {
  it("stores the fetched metadata and defaults to Unsorted", async () => {
    const user = await signIn();
    const link = await save(user, "example.com/page", { notes: "read me" });
    expect(link).toMatchObject({ ...METADATA, url: "https://example.com/page", notes: "read me", status: "unread", isFavorite: false });
    const { items } = (await user.get("/api/collections")).body;
    expect(items[0]).toMatchObject({ name: "Unsorted", linkCount: 1, id: link.collectionId });
  });

  it("still saves when the page cannot be fetched, using the URL as the title", async () => {
    fetchMock.mockRejectedValue(new Error("timeout"));
    const link = await save(await signIn(), "https://down.test/");
    expect(link).toMatchObject({ title: "https://down.test/", description: "", previewImage: "" });
  });

  it("rejects the same link twice, however it is written", async () => {
    const user = await signIn();
    await save(user, "https://Example.com/a/?b=2&a=1&utm_source=x#top");
    const res = await user.post("/api/links", { url: "https://example.com:443/a?a=1&b=2" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("You already saved this link");
    // Another user may save it.
    await save(await signIn(), "https://example.com/a?a=1&b=2");
  });

  it("rejects invalid input", async () => {
    const user = await signIn();
    for (const body of [
      {},
      { url: "" },
      { url: "javascript:alert(1)" },
      { url: "file:///etc/passwd" },
      { url: "https://user:secret@example.com" },
      { url: "https://example.com", collectionId: "nope" },
      { url: "https://example.com", notes: "x".repeat(5001) },
    ]) {
      expect((await user.post("/api/links", body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores fields a client must not set", async () => {
    const user = await signIn();
    const link = await save(user, "https://example.com", { userId: "b".repeat(24), isFavorite: true });
    expect(link.isFavorite).toBe(false);
    expect((await user.get("/api/links")).body.total).toBe(1);
  });
});

describe("plan limit", () => {
  const limit = PLANS.free.linkCap;

  it("allows the last free link and blocks the next", async () => {
    const user = await signIn();
    await seed(user, limit - 1);
    await save(user, "https://example.com/last");
    const res = await user.post("/api/links", { url: "https://example.com/over" });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain(String(limit));
  });

  it("cannot be exceeded by saving in parallel", async () => {
    const user = await signIn();
    await seed(user, limit - 1);
    await Promise.all([1, 2, 3, 4].map((n) => user.post("/api/links", { url: `https://example.com/${n}` })));
    expect(await Link.countDocuments({ userId: user.user._id })).toBeLessThanOrEqual(limit);
  });

  it("does not apply to paid plans", async () => {
    const user = await signIn("pro");
    await seed(user, limit);
    await save(user, "https://example.com/more");
  });
});

describe("listing", () => {
  it("paginates newest first and filters", async () => {
    const user = await signIn();
    const work = await newCollection(user, "Work");
    const one = await save(user, "https://example.com/1");
    const two = await save(user, "https://example.com/2", { collectionId: work.id });
    const three = await save(user, "https://example.com/3", { collectionId: work.id });
    await user.patch(`/api/links/${two.id}/favorite`);
    await user.patch(`/api/links/${three.id}/status`, { status: "archived" });

    const ids = async (query: string) =>
      (await user.get(`/api/links?${query}`)).body.items.map((l: { id: string }) => l.id);
    expect(await ids("")).toEqual([three.id, two.id, one.id]);
    expect(await ids(`collectionId=${work.id}`)).toEqual([three.id, two.id]);
    expect(await ids("favorite=true")).toEqual([two.id]);
    expect(await ids("favorite=false")).toEqual([three.id, one.id]);
    expect(await ids("status=archived")).toEqual([three.id]);
    expect(await ids(`collectionId=${work.id}&status=unread&favorite=true`)).toEqual([two.id]);

    const page = (await user.get("/api/links?page=2&limit=2")).body;
    expect(page).toMatchObject({ page: 2, limit: 2, total: 3, totalPages: 2 });
    expect(page.items.map((l: { id: string }) => l.id)).toEqual([one.id]);
  });

  it("rejects bad query parameters", async () => {
    const user = await signIn();
    for (const query of ["page=0", "limit=101", "status=new", "favorite=yes", "collectionId=1", "status=read&status=unread"]) {
      expect((await user.get(`/api/links?${query}`)).status, query).toBe(400);
    }
  });
});

describe("changing", () => {
  it("edits, and refetches only when the URL changes", async () => {
    const user = await signIn();
    const link = await save(user, "https://example.com/old");
    await save(user, "https://example.com/taken");

    const edited = await user.patch(`/api/links/${link.id}`, { title: "Mine", notes: "n" });
    expect(edited.body.link).toMatchObject({ title: "Mine", notes: "n" });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValue({ ...METADATA, title: "New page" });
    const moved = await user.patch(`/api/links/${link.id}`, { url: "https://example.com/new" });
    expect(moved.body.link).toMatchObject({ url: "https://example.com/new", title: "New page" });

    expect((await user.patch(`/api/links/${link.id}`, { url: "https://example.com/taken" })).status).toBe(409);
    expect((await user.patch(`/api/links/${link.id}`, {})).status).toBe(400);
    expect((await user.patch(`/api/links/${link.id}`, { title: "" })).status).toBe(400);
  });

  it("toggles favorite, changes status, moves and deletes", async () => {
    const user = await signIn();
    const work = await newCollection(user, "Work");
    const link = await save(user, "https://example.com");

    expect((await user.patch(`/api/links/${link.id}/favorite`)).body.link.isFavorite).toBe(true);
    expect((await user.patch(`/api/links/${link.id}/favorite`)).body.link.isFavorite).toBe(false);
    expect((await user.patch(`/api/links/${link.id}/status`, { status: "read" })).body.link.status).toBe("read");
    expect((await user.patch(`/api/links/${link.id}/status`, { status: "gone" })).status).toBe(400);
    expect((await user.post("/api/links/move", { linkIds: [link.id], collectionId: work.id })).body.moved).toBe(1);
    expect((await user.get(`/api/links/${link.id}`)).body.link.collectionId).toBe(work.id);
    expect((await user.delete(`/api/links/${link.id}`)).status).toBe(204);
    expect((await user.get(`/api/links/${link.id}`)).status).toBe(404);
    expect((await user.get("/api/links/not-an-id")).status).toBe(400);
  });
});
