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
  } finally {
    await client.close();
  }
}

await main();
