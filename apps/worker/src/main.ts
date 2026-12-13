import { startBoss } from "./boss.js";
import { EnvError, loadWorkerEnv } from "./env.js";

try {
  const env = loadWorkerEnv(process.env);
  const boss = await startBoss(env.DATABASE_URL);
  const shutdown = (): void => {
    void boss.stop().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  console.log("worker ready");
} catch (err) {
  if (err instanceof EnvError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
