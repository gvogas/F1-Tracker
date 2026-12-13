import { PgBoss } from "pg-boss";

export async function startBoss(url: string): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: url, schema: "pgboss" });
  boss.on("error", (err) => {
    console.error("pg-boss error", err);
  });
  await boss.start();
  return boss;
}
