import mongoose from "mongoose";
import { app } from "./app";
import { env } from "./config/env";
import { connectDb } from "./db/connect";
import { resumePendingExtractions } from "./services/extraction";
import { failInterruptedImports } from "./services/import/job";
import { migrate } from "./services/migrate";
import { ensureSuperAdmins } from "./services/superAdmin";
import { startMetadataBackfill } from "./services/metadataBackfill";

// Listen first so /api/health can report a database that is still unreachable.
const server = app.listen(env.PORT, (error) => {
  if (error) {
    console.error(`[server] could not listen on port ${env.PORT}: ${error.message}`);
    process.exit(1);
  }
  console.log(`[server] listening on http://localhost:${env.PORT}`);
});

void connectDb(env.MONGODB_URI)
  .then(async () => {
    await migrate();
    await ensureSuperAdmins();
    await failInterruptedImports();
    await resumePendingExtractions();
    void startMetadataBackfill();
  })
  .catch((error) => console.error("[startup] could not resume background work", error));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close();
    mongoose.disconnect().finally(() => process.exit(0));
  });
}
