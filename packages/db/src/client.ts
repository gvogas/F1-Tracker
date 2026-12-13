import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";

export interface DbClient {
  db: PostgresJsDatabase<typeof schema>;
  sql: postgres.Sql;
  close(): Promise<void>;
}

export function createDb(url: string): DbClient {
  const sql = postgres(url);
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end() };
}
