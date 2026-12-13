import { existsSync } from "node:fs";
import { join } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, type DbClient } from "./client.js";
import { migrationsFolder } from "./migrationsFolder.js";

export interface TestDb extends Pick<DbClient, "db" | "sql"> {
  url: string;
  stop(): Promise<void>;
}

export async function startTestDb(): Promise<TestDb> {
  const container = await new PostgreSqlContainer("postgres:17").start();
  try {
    const url = container.getConnectionUri();
    const client = createDb(url);
    try {
      if (existsSync(join(migrationsFolder, "meta", "_journal.json"))) {
        await migrate(client.db, { migrationsFolder });
      }
    } catch (err) {
      await client.close();
      throw err;
    }
    return {
      url,
      db: client.db,
      sql: client.sql,
      stop: async () => {
        try {
          await client.close();
        } finally {
          await container.stop();
        }
      },
    };
  } catch (err) {
    await container.stop();
    throw err;
  }
}
