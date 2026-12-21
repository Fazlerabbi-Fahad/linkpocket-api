import { Environment, Paddle } from "@paddle/paddle-node-sdk";
import { env } from "../config/env";
import { AppError } from "../utils/errors";

let client: Paddle | undefined;

/** The app runs without Paddle configured; only billing actions need it. */
export function getPaddle(): Paddle {
  if (!env.PADDLE_API_KEY) throw new AppError(503, "Billing is not configured on this server");
  client ??= new Paddle(env.PADDLE_API_KEY, {
    environment: env.PADDLE_ENV === "production" ? Environment.production : Environment.sandbox,
  });
  return client;
}
