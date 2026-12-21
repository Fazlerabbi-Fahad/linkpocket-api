import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { Collection } from "../src/models/Collection";
import { clearDb, signIn, startDb, stopDb } from "./helpers";

vi.mock("../src/services/metadata", () => ({
  fetchMetadata: vi.fn().mockResolvedValue({ title: "t", description: "", faviconUrl: "", previewImage: "" }),
}));

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

type User = Awaited<ReturnType<typeof signIn>>;
const create = async (user: User, body: object) => (await user.post("/api/collections", body)).body.collection;
const list = async (user: User) => (await user.get("/api/collections")).body.items;

describe("Unsorted", () => {
  it("is created when a user registers", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ name: "New", email: "new@example.com", password: "a-long-password" });
    expect(res.status).toBe(201);
    expect(await Collection.find({ userId: res.body.user.id })).toMatchObject([{ name: "Unsorted", isDefault: true }]);
  });

  it("is created once for an existing account, even with parallel requests", async () => {
    const user = await signIn();
    await Promise.all([list(user), list(user), list(user)]);
    expect(await list(user)).toHaveLength(1);
  });

  it("cannot be deleted, renamed or nested, but can be restyled", async () => {
    const user = await signIn();
    const [unsorted] = await list(user);
    const other = await create(user, { name: "Other" });
    expect((await user.delete(`/api/collections/${unsorted.id}`)).status).toBe(400);
    expect((await user.patch(`/api/collections/${unsorted.id}`, { name: "Inbox" })).status).toBe(400);
    expect((await user.patch(`/api/collections/${unsorted.id}`, { parentId: other.id })).status).toBe(400);
    expect((await user.post("/api/collections", { name: "x", parentId: unsorted.id })).status).toBe(400);
    expect((await user.patch(`/api/collections/${unsorted.id}`, { color: "#000000" })).status).toBe(200);
  });
});

describe("collections", () => {
  it("requires authentication on every route", async () => {
    const id = "a".repeat(24);
    for (const [method, path] of [
      ["get", "/api/collections"],
      ["post", "/api/collections"],
      ["get", `/api/collections/${id}`],
      ["patch", `/api/collections/${id}`],
      ["delete", `/api/collections/${id}`],
    ] as const) {
      expect((await request(app)[method](path)).status, `${method} ${path}`).toBe(401);
    }
  });

  it("creates, reads and updates", async () => {
    const user = await signIn();
    const made = await create(user, { name: " Work ", description: "d", color: "#ff0000", icon: "💼" });
    expect(made).toMatchObject({ name: "Work", color: "#ff0000", icon: "💼", parentId: null, linkCount: 0 });
    const res = await user.patch(`/api/collections/${made.id}`, { name: "Job", position: 5 });
    expect(res.body.collection).toMatchObject({ name: "Job", position: 5, color: "#ff0000" });
    expect((await user.get(`/api/collections/${made.id}`)).body.collection.name).toBe("Job");
  });

  it("validates input", async () => {
    const user = await signIn();
    for (const body of [{}, { name: "  " }, { name: "x".repeat(61) }, { name: "x", color: "red" }, { name: "x", parentId: "1" }]) {
      expect((await user.post("/api/collections", body)).status, JSON.stringify(body)).toBe(400);
    }
    const made = await create(user, { name: "x" });
    expect((await user.patch(`/api/collections/${made.id}`, {})).status).toBe(400);
  });

  it("allows only one level of nesting", async () => {
    const user = await signIn();
    const parent = await create(user, { name: "Parent" });
    const child = await create(user, { name: "Child", parentId: parent.id });
    const other = await create(user, { name: "Other" });
    expect(child.parentId).toBe(parent.id);
    expect((await user.post("/api/collections", { name: "Grandchild", parentId: child.id })).status).toBe(400);
    expect((await user.patch(`/api/collections/${parent.id}`, { parentId: other.id })).status).toBe(400);
    expect((await user.patch(`/api/collections/${other.id}`, { parentId: other.id })).status).toBe(400);
  });

  it("moves links to Unsorted and promotes sub-collections on delete", async () => {
    const user = await signIn();
    const [unsorted] = await list(user);
    const parent = await create(user, { name: "Parent" });
    const child = await create(user, { name: "Child", parentId: parent.id });
    await user.post("/api/links", { url: "https://example.com/1", collectionId: parent.id });
    await user.post("/api/links", { url: "https://example.com/2", collectionId: child.id });

    const res = await user.delete(`/api/collections/${parent.id}`);
    expect(res.body).toEqual({ movedLinks: 1 });
    const after = await list(user);
    expect(after.find((c: { id: string }) => c.id === unsorted.id).linkCount).toBe(1);
    expect(after.find((c: { id: string }) => c.id === child.id)).toMatchObject({ parentId: null, linkCount: 1 });
    expect((await user.get("/api/links")).body.total).toBe(2);
  });

  it("is private to its owner", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const made = await create(alice, { name: "Private" });
    expect((await bob.get(`/api/collections/${made.id}`)).status).toBe(404);
    expect((await bob.patch(`/api/collections/${made.id}`, { name: "Mine" })).status).toBe(404);
    expect((await bob.delete(`/api/collections/${made.id}`)).status).toBe(404);
    expect((await bob.post("/api/collections", { name: "x", parentId: made.id })).status).toBe(404);
    expect(await list(bob)).toHaveLength(1);
  });
});
