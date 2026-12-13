import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url:
      process.env["DATABASE_URL"] ?? "postgres://slipstream:slipstream@localhost:5432/slipstream",
  },
});
