import { defineConfig, devices } from "@playwright/test";

// Runs the built app on the demo season. `pnpm build` first, and point DATABASE_URL at a database
// with the migrations and the demo data (see the README).

const DATABASE_URL = process.env["DATABASE_URL"];
if (!DATABASE_URL) throw new Error("DATABASE_URL is required but not set");

const API = "http://localhost:3100";
const WEB = "http://localhost:4173";
const CI = Boolean(process.env["CI"]);

export default defineConfig({
  testDir: ".",
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["list"]] : "list",
  use: { baseURL: WEB, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "worker",
      command: "node dist/replayBroadcast.js",
      cwd: "../apps/worker",
      env: { DATABASE_URL },
      wait: { stdout: /on air/ },
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      name: "api",
      command: "node dist/server.js",
      cwd: "../apps/api",
      env: { DATABASE_URL, PORT: "3100", LOG_LEVEL: "warn" },
      url: `${API}/healthz`,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      name: "web",
      command: "pnpm exec vite preview --port 4173 --strictPort",
      cwd: "../apps/web",
      env: { API_PROXY: API },
      url: WEB,
    },
  ],
});
