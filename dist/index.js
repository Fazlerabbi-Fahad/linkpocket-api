"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const mongoose_1 = __importDefault(require("mongoose"));
const app_1 = require("./app");
const env_1 = require("./config/env");
const connect_1 = require("./db/connect");
const extraction_1 = require("./services/extraction");
const job_1 = require("./services/import/job");
const migrate_1 = require("./services/migrate");
const superAdmin_1 = require("./services/superAdmin");
const metadataBackfill_1 = require("./services/metadataBackfill");
// Listen first so /api/health can report a database that is still unreachable.
const server = app_1.app.listen(env_1.env.PORT, (error) => {
    if (error) {
        console.error(`[server] could not listen on port ${env_1.env.PORT}: ${error.message}`);
        process.exit(1);
    }
    console.log(`[server] listening on http://localhost:${env_1.env.PORT}`);
});
void (0, connect_1.connectDb)(env_1.env.MONGODB_URI)
    .then(async () => {
    await (0, migrate_1.migrate)();
    await (0, superAdmin_1.ensureSuperAdmins)();
    await (0, job_1.failInterruptedImports)();
    await (0, extraction_1.resumePendingExtractions)();
    void (0, metadataBackfill_1.startMetadataBackfill)();
})
    .catch((error) => console.error("[startup] could not resume background work", error));
for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
        server.close();
        mongoose_1.default.disconnect().finally(() => process.exit(0));
    });
}
