import { createDb } from "@slipstream/db";
import { buildApp } from "./app.js";
import { EnvError, loadEnv } from "./env.js";
import { createHub, followBroadcast } from "./liveHub.js";

try {
  const env = loadEnv(process.env);
  const client = createDb(env.DATABASE_URL);
  const live = createHub();
  const app = buildApp({ env, db: client.db, live });
  const broadcast = await followBroadcast(live, client, (err) =>
    app.log.error({ err }, "live broadcast error"),
  );
  app.addHook("onClose", async () => {
    await broadcast.stop();
    await client.close();
  });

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
