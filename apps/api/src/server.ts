import { createDb } from "@slipstream/db";
import { buildApp } from "./app.js";
import { EnvError, loadEnv } from "./env.js";

try {
  const env = loadEnv(process.env);
  const client = createDb(env.DATABASE_URL);
  const app = buildApp({ env, db: client.db });
  app.addHook("onClose", () => client.close());

  const shutdown = (): void => {
    void app.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
} catch (err) {
  if (err instanceof EnvError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
