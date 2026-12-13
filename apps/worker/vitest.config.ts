import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    execArgv: ["--no-experimental-webstorage"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
