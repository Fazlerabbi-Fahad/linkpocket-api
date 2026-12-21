import mongoose from "mongoose";

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

const STATES: Record<number, string> = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

export const dbStatus = () => STATES[mongoose.connection.readyState] ?? "unknown";
export const isDbConnected = () => mongoose.connection.readyState === 1;

// After the first successful connection the driver reconnects by itself; these only log it.
// Failures before that are reported by the retry loop in connectDb.
let hasConnected = false;
mongoose.connection.on("disconnected", () => hasConnected && console.warn("[db] disconnected"));
mongoose.connection.on("reconnected", () => console.log("[db] reconnected"));
mongoose.connection.on("error", (err) => hasConnected && console.error(`[db] error: ${err.message}`));

/** Retries the first connection forever, with exponential backoff. */
export async function connectDb(uri: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      console.log(`[db] connecting (attempt ${attempt})`);
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5_000 });
      hasConnected = true;
      console.log(`[db] connected to "${mongoose.connection.name}" on ${mongoose.connection.host}`);
      return;
    } catch (err) {
      const delay = Math.min(BASE_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[db] connection failed: ${message}. Retrying in ${delay / 1000}s`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
