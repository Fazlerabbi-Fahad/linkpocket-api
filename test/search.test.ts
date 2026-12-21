import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { toSearchTerms } from "../src/schemas/search";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({
  fetchMetadata: vi.fn().mockResolvedValue({ title: "Untitled", description: "", faviconUrl: "", previewImage: "" }),
}));

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

type User = Awaited<ReturnType<typeof signIn>>;
let n = 0;

async function save(user: User, extra: Record<string, unknown> = {}) {
  const res = await user.post("/api/links", { url: `https://site.test/${++n}`, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.link;
}

async function search(user: User, params: Record<string, string>) {
  const res = await user.get(`/api/links/search?${new URLSearchParams(params)}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

const ids = async (user: User, params: Record<string, string>) =>
  (await search(user, params)).items.map((l: { id: string }) => l.id);

describe("search", () => {
  it("requires authentication", async () => {
    expect((await request(app).get("/api/links/search?q=a")).status).toBe(401);
  });

  it("finds words in the title, description, notes, URL and tags", async () => {
    const user = await signIn("pro");
    const title = await save(user, { title: "Kubernetes guide" });
    const notes = await save(user, { notes: "about gardening" });
    const url = await save(user, { url: "https://astronomy.test/stars" });
    const tags = await save(user, { tags: ["cooking"] });
    const description = await save(user);
    await user.patch(`/api/links/${description.id}`, { description: "A volcano tour" });

    expect(await ids(user, { q: "kubernetes" })).toEqual([title.id]);
    expect(await ids(user, { q: "gardening" })).toEqual([notes.id]);
    expect(await ids(user, { q: "astronomy" })).toEqual([url.id]);
    expect(await ids(user, { q: "cooking" })).toEqual([tags.id]);
    expect(await ids(user, { q: "volcanoes" })).toEqual([description.id]);
    expect(await ids(user, { q: "nothing-like-this" })).toEqual([]);
  });

  it("ranks a title match first by relevance, and newest first by date", async () => {
    const user = await signIn("pro");
    const inTitle = await save(user, { title: "Rust" });
    const inNotes = await save(user, { notes: "rust" });
    expect(await ids(user, { q: "rust" })).toEqual([inTitle.id, inNotes.id]);
    expect(await ids(user, { q: "rust", sort: "date" })).toEqual([inNotes.id, inTitle.id]);
  });

  it("combines the text with collection, status, favorite and tag filters", async () => {
    const user = await signIn("pro");
    const work = (await user.post("/api/collections", { name: "Work" })).body.collection;
    const a = await save(user, { title: "python one", tags: ["x", "y"], collectionId: work.id });
    const b = await save(user, { title: "python two", tags: ["x"] });
    const c = await save(user, { title: "other", tags: ["y"] });
    await user.patch(`/api/links/${a.id}/favorite`);
    await user.patch(`/api/links/${b.id}/status`, { status: "read" });

    const sorted = async (params: Record<string, string>) => (await ids(user, { sort: "date", ...params })).sort();
    expect(await sorted({ q: "python" })).toEqual([a.id, b.id].sort());
    expect(await sorted({ q: "python", collectionId: work.id })).toEqual([a.id]);
    expect(await sorted({ q: "python", status: "read" })).toEqual([b.id]);
    expect(await sorted({ q: "python", favorite: "true" })).toEqual([a.id]);
    expect(await sorted({ q: "python", tags: "y" })).toEqual([a.id]);
    expect(await sorted({ tags: "x,Y" })).toEqual([a.id, b.id, c.id].sort());
    expect(await sorted({ tags: "x,y", tagMatch: "all" })).toEqual([a.id]);
  });

  it("paginates", async () => {
    const user = await signIn("pro");
    for (let i = 0; i < 3; i++) await save(user, { title: "paged" });
    const page = await search(user, { q: "paged", page: "2", limit: "2" });
    expect(page).toMatchObject({ page: 2, limit: 2, total: 3, totalPages: 2 });
    expect(page.items).toHaveLength(1);
  });

  it("treats search operators as ordinary text", async () => {
    expect(toSearchTerms('  -draft "exact phrase" e-mail --x \\ ')).toBe("draft exact phrase e-mail x");
    const user = await signIn("pro");
    const link = await save(user, { title: "draft notes" });
    // Unescaped, "-draft" would exclude this link.
    expect(await ids(user, { q: "notes -draft" })).toEqual([link.id]);
    for (const q of ['"', "-", "$where", "a.*(", "{}"]) await search(user, { q });
  });

  it("rejects bad parameters", async () => {
    const user = await signIn("pro");
    for (const query of [
      `q=${"a".repeat(201)}`,
      "q=a&q=b",
      "tagMatch=some",
      "sort=title",
      "page=0",
      `tags=${"x".repeat(31)}`,
    ]) {
      expect((await user.get(`/api/links/search?${query}`)).status, query).toBe(400);
    }
    // Bracket syntax is not parsed into objects, so no query operator can be injected.
    expect((await user.get("/api/links/search?q[$ne]=1")).status).toBe(200);
  });

  it("never returns another user's links", async () => {
    const alice = await signIn("pro");
    const bob = await signIn("pro");
    const work = (await alice.post("/api/collections", { name: "Work" })).body.collection;
    await save(alice, { title: "confidential plan", tags: ["secret"], collectionId: work.id });
    const bobs = await save(bob, { title: "confidential recipe" });

    expect(await ids(bob, {})).toEqual([bobs.id]);
    expect(await ids(bob, { q: "confidential" })).toEqual([bobs.id]);
    expect(await ids(bob, { q: "plan" })).toEqual([]);
    expect(await ids(bob, { tags: "secret" })).toEqual([]);
    expect(await ids(bob, { collectionId: work.id })).toEqual([]);
    // A userId in the query string is ignored.
    expect(await ids(bob, { userId: alice.user.id })).toEqual([bobs.id]);
  });
});
