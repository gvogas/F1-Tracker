import { createDb } from "@slipstream/db";
import { startBoss } from "./boss.js";
import { EnvError, loadWorkerEnv } from "./env.js";
import {
  handleCalendar,
  handleForecasts,
  handleSessionLight,
  handleStandings,
} from "./handlers.js";
import { failStaleRuns } from "./jobs/runJob.js";
import { startLive } from "./live/supervisor.js";
import { CALENDAR_CRON, FORECASTS_CRON, ensureQueues, queueName } from "./schedule.js";
import { createClients } from "./upstream/clients.js";

try {
  const env = loadWorkerEnv(process.env);
  const client = createDb(env.DATABASE_URL);
  const { db } = client;
  await failStaleRuns(db);
  const boss = await startBoss(env.DATABASE_URL);

  const deps = { db, sender: boss, ...createClients(env) };

  await ensureQueues(boss);

  // Job functions record ingestion_runs themselves via runJob; handlers rethrow so pg-boss retries.
  await boss.work(queueName("sync:calendar"), () => handleCalendar(deps));
  await boss.work(queueName("sync:forecasts"), async () => {
    await handleForecasts(deps);
  });
  await boss.work<{ sessionKey: number }>(queueName("sync:session-light"), (jobs) =>
    handleSessionLight(deps, jobs),
  );
  await boss.work<{ sessionKey: number }>(queueName("sync:standings"), (jobs) =>
    handleStandings(deps, jobs),
  );

  await boss.schedule(queueName("sync:calendar"), CALENDAR_CRON, null, { tz: "UTC" });
  await boss.schedule(queueName("sync:forecasts"), FORECASTS_CRON, null, { tz: "UTC" });

  const live = await startLive({ db, sql: client.sql, feedUrl: env.F1_LIVE_URL });

  const shutdown = (): void => {
    void Promise.all([live.stop(), boss.stop()])
      .then(() => client.close())
      .finally(() => process.exit(0));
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
