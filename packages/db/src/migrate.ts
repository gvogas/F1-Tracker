import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./client.js";
import { migrationsFolder } from "./migrationsFolder.js";

async function main(): Promise<void> {
  const url = process.env["DATABASE_URL"];
  if (!url) {
    console.error("DATABASE_URL is required but not set");
    process.exit(1);
  }
  const client = createDb(url);
  try {
    await migrate(client.db, { migrationsFolder });
  } catch (err) {
    console.error(`migration failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

await main();
