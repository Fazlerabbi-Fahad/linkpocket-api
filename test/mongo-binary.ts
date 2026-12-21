import { MongoMemoryServer } from "mongodb-memory-server";

/** Downloads the MongoDB binary once, before test files can race each other for it. */
export default async function setup() {
  const server = await MongoMemoryServer.create();
  await server.stop();
}
