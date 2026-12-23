import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // The linear-time tests compare CPU times; on a loaded CI runner a case can land
    // just over its limit (a different one each run). A quadratic grammar fails every attempt.
    retry: process.env.CI ? 2 : 0,
  },
});
