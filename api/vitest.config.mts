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
      DOC_SERVICE_URL: "http://127.0.0.1:1", // each test that needs it starts a fake service
      DOC_SERVICE_TOKEN: "test-service-token",
      FILES_DIR: "/tmp/supplier-portal-test-files",
    },
    testTimeout: 20_000,
    hookTimeout: 180_000,
  },
});
