import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: "./test/globalSetup.ts",
    // Values the API's config needs. MONGO_URL is not used: each test file
    // connects to the in-memory database started in globalSetup.
    env: {
      JWT_SECRET: "test-secret-for-vitest-only",
      SEED_PASSWORD: "test-password",
      MONGO_URL: "unused-in-tests",
      SIMULATED_CLOCK: "true",
    },
    testTimeout: 20_000,
    hookTimeout: 180_000,
  },
});
