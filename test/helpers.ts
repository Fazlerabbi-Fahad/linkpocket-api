import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import { ExtensionToken } from "../src/models/ExtensionToken";
import { Collection } from "../src/models/Collection";
import { ImportJob } from "../src/models/ImportJob";
import { Link } from "../src/models/Link";
import { Prompt } from "../src/models/Prompt";
import { AuditLog } from "../src/models/AuditLog";
import { LoginEvent } from "../src/models/LoginEvent";
import { Payment } from "../src/models/Payment";
import { User } from "../src/models/User";
import { WebhookEvent } from "../src/models/WebhookEvent";
import { Subscription } from "../src/models/Subscription";
import { Team } from "../src/models/Team";

let mongo: MongoMemoryServer;

export async function startDb() {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  // The unique indexes are part of the behaviour under test.
  await Promise.all([User.init(), Collection.init(), Link.init(), ImportJob.init(), WebhookEvent.init(), Subscription.init(), Team.init(), ExtensionToken.init(), Prompt.init(), AuditLog.init(), LoginEvent.init(), Payment.init()]);
}

export async function stopDb() {
  await mongoose.disconnect();
  await mongo?.stop();
}

export const clearDb = () => Promise.all([User.deleteMany(), Collection.deleteMany(), Link.deleteMany(), ImportJob.deleteMany(), WebhookEvent.deleteMany(), Subscription.deleteMany(), Team.deleteMany(), ExtensionToken.deleteMany(), Prompt.deleteMany(), AuditLog.deleteMany(), LoginEvent.deleteMany(), Payment.deleteMany()]);

let counter = 0;

/** A signed-in user and a shortcut for making requests as them. */
export async function signIn(plan: "free" | "pro" | "team" = "free") {
  const user = await User.create({
    email: `user${++counter}@example.com`,
    name: "Test",
    passwordHash: "unused",
    plan,
  });
  const cookie = `lp_token=${jwt.sign({}, process.env.JWT_SECRET!, { subject: user.id })}`;
  const send = (method: "get" | "post" | "put" | "patch" | "delete", path: string) =>
    request(app)[method](path).set("Cookie", cookie);
  return {
    user,
    cookie,
    get: (path: string) => send("get", path),
    post: (path: string, body?: object) => send("post", path).send(body),
    patch: (path: string, body?: object) => send("patch", path).send(body),
    put: (path: string) => send("put", path),
    delete: (path: string) => send("delete", path),
  };
}
