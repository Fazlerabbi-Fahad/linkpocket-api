import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { Link } from "../src/models/Link";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({
  fetchMetadata: vi.fn().mockResolvedValue({ title: "t", description: "", faviconUrl: "", previewImage: "" }),
}));

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

type User = Awaited<ReturnType<typeof signIn>>;
let n = 0;

async function save(user: User, tags: string[] = []) {
  const res = await user.post("/api/links", { url: `https://example.com/${++n}`, tags });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.link;
}

const tagsOf = async (user: User, id: string) => (await user.get(`/api/links/${id}`)).body.link.tags;
const allTags = async (user: User) => (await user.get("/api/tags")).body.items;
const many = (count: number) => Array.from({ length: count }, (_, i) => `tag${i}`);

describe("tags on a link", () => {
  it("are trimmed, lowercased and deduplicated", async () => {
    const user = await signIn();
    const link = await save(user, ["  React ", "react", "Web   Dev"]);
    expect(link.tags).toEqual(["react", "web dev"]);
    const res = await user.patch(`/api/links/${link.id}`, { tags: ["B", "a", "b"] });
    expect(res.body.link.tags).toEqual(["b", "a"]);
    expect((await user.patch(`/api/links/${link.id}`, { tags: [] })).body.link.tags).toEqual([]);
  });

  it("are limited in length and number", async () => {
    const user = await signIn();
    const link = await save(user);
    for (const tags of [["x".repeat(31)], [" "], ["a,b"], many(21), "react", [1]]) {
      expect((await user.patch(`/api/links/${link.id}`, { tags })).status, JSON.stringify(tags)).toBe(400);
    }
    expect((await user.patch(`/api/links/${link.id}`, { tags: ["x".repeat(30)] })).status).toBe(200);
    expect((await user.patch(`/api/links/${link.id}`, { tags: many(20) })).status).toBe(200);
  });
});

describe("tag API", () => {
  it("requires authentication", async () => {
    for (const [method, path] of [
      ["get", "/api/tags"],
      ["patch", "/api/tags"],
      ["delete", "/api/tags?name=a"],
      ["post", "/api/tags/bulk"],
      ["post", "/api/links/bulk-delete"],
    ] as const) {
      expect((await request(app)[method](path)).status, `${method} ${path}`).toBe(401);
    }
  });

  it("lists tags with counts, most used first", async () => {
    const user = await signIn();
    await save(user, ["b", "a"]);
    await save(user, ["b"]);
    await save(user);
    expect(await allTags(user)).toEqual([
      { name: "b", count: 2 },
      { name: "a", count: 1 },
    ]);
  });

  it("renames a tag everywhere and merges it into an existing one", async () => {
    const user = await signIn();
    const one = await save(user, ["js", "web"]);
    const two = await save(user, ["js", "javascript", "x"]);
    const res = await user.patch("/api/tags", { from: "JS", to: "JavaScript" });
    expect(res.body).toEqual({ updated: 2 });
    expect(await tagsOf(user, one.id)).toEqual(["javascript", "web"]);
    expect(await tagsOf(user, two.id)).toEqual(["javascript", "x"]);
    expect((await user.patch("/api/tags", { from: "missing", to: "y" })).status).toBe(404);
    expect((await user.patch("/api/tags", { from: "web", to: "WEB" })).status).toBe(400);
  });

  it("treats a tag that looks like a field reference as text", async () => {
    const user = await signIn();
    const link = await save(user, ["old"]);
    await user.patch("/api/tags", { from: "old", to: "$title" });
    expect(await tagsOf(user, link.id)).toEqual(["$title"]);
    await user.post("/api/tags/bulk", { linkIds: [link.id], add: ["$notes"] });
    expect(await tagsOf(user, link.id)).toEqual(["$title", "$notes"]);
  });

  it("deletes a tag from every link", async () => {
    const user = await signIn();
    const link = await save(user, ["a", "c++ & co"]);
    await save(user, ["c++ & co"]);
    const res = await user.delete(`/api/tags?name=${encodeURIComponent("C++ & Co")}`);
    expect(res.body).toEqual({ updated: 2 });
    expect(await tagsOf(user, link.id)).toEqual(["a"]);
    expect((await user.delete("/api/tags?name=a-missing-one")).status).toBe(404);
  });

  it("adds and removes tags on many links, skipping any that would exceed the limit", async () => {
    const user = await signIn();
    const plain = await save(user, ["keep", "drop"]);
    const full = await save(user, many(20));

    const res = await user.post("/api/tags/bulk", { linkIds: [plain.id, full.id], add: ["New", "keep"] });
    expect(res.body).toEqual({ updated: 1, skipped: 1 });
    expect(await tagsOf(user, plain.id)).toEqual(["keep", "drop", "new"]);
    expect(await tagsOf(user, full.id)).toHaveLength(20);

    // Removing makes room, so a swap on a full link is allowed.
    const swap = await user.post("/api/tags/bulk", { linkIds: [full.id], add: ["new"], remove: ["tag0"] });
    expect(swap.body).toEqual({ updated: 1, skipped: 0 });
    await user.post("/api/tags/bulk", { linkIds: [plain.id], remove: ["drop"] });
    expect(await tagsOf(user, plain.id)).toEqual(["keep", "new"]);

    for (const body of [{ linkIds: [] , add: ["a"] }, { linkIds: [plain.id] }, { linkIds: [plain.id], add: ["a"], remove: ["A"] }]) {
      expect((await user.post("/api/tags/bulk", body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("bulk deletes links", async () => {
    const user = await signIn();
    const links = [await save(user), await save(user), await save(user)];
    const res = await user.post("/api/links/bulk-delete", { linkIds: [links[0].id, links[1].id] });
    expect(res.body).toEqual({ deleted: 2 });
    expect((await user.get("/api/links")).body.total).toBe(1);
  });

  it("never exposes or changes another user's tags and links", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const link = await save(alice, ["secret", "shared"]);
    await save(bob, ["shared"]);

    expect(await allTags(bob)).toEqual([{ name: "shared", count: 1 }]);
    expect((await bob.patch("/api/tags", { from: "secret", to: "stolen" })).status).toBe(404);
    expect((await bob.delete("/api/tags?name=secret")).status).toBe(404);
    await bob.patch("/api/tags", { from: "shared", to: "bobs" });
    await bob.delete("/api/tags?name=bobs");
    expect((await bob.post("/api/tags/bulk", { linkIds: [link.id], add: ["x"] })).body).toEqual({ updated: 0, skipped: 0 });
    expect((await bob.post("/api/links/bulk-delete", { linkIds: [link.id] })).body).toEqual({ deleted: 0 });
    expect((await Link.findById(link.id))!.tags).toEqual(["secret", "shared"]);
  });
});
