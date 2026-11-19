import { defineConfig } from "vitest/config";

// Browser tests need Chrome or Chromium and a built web app, so they are not part of `npm test`.
export default defineConfig({
  test: {
    include: ["tests/e2e/**/*.e2e.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
