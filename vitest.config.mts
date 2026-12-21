import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/mongo-binary.ts"],
    setupFiles: ["test/env.ts"],
    hookTimeout: 60_000,
    testTimeout: 20_000,
  },
});
