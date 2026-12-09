import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Only the end-to-end suite, which needs a running server (see the test header).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["e2e/**/*.e2e.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
