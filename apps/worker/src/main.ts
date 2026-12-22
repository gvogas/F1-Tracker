import { TELEMETRY_CHANNEL, createDb } from "@slipstream/db";
import { startBoss } from "./boss.js";
import { EnvError, loadWorkerEnv } from "./env.js";
import {
  handleCalendar,
  handleForecasts,
  handleSessionLight,
  handleStandings,
  handleTelemetry,
} from "./handlers.js";
import { requestTelemetry } from "./jobs/hydrateTelemetry.js";
import { failStaleRuns } from "./jobs/runJob.js";
import { startLive } from "./live/supervisor.js";
import {
  CALENDAR_CRON,
  FORECASTS_CRON,
  enqueueTelemetry,
  ensureQueues,
  queueName,
} from "./schedule.js";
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
  // Not only by the clock: a new deployment has no calendar, and one that was down missed jobs.
  await boss.send(queueName("sync:calendar"), {}, { singletonSeconds: 3600 });

  await boss.work<{ sessionKey: number }>(queueName("hydrate:telemetry"), (jobs) =>
    handleTelemetry({ ...deps, budgetMb: env.TELEMETRY_BUDGET_MB }, jobs),
  );

  const queueTelemetry = (): void => {
    enqueueTelemetry(db, boss, new Date()).catch((err: unknown) => {
      console.error("could not queue telemetry", err);
    });
  };
  // The session row is the request and the notification only a nudge, so one sent while the
  // worker was away is picked up on (re)connecting.
  await client.sql.listen(TELEMETRY_CHANNEL, queueTelemetry, queueTelemetry);

  const live = await startLive({
    db,
    sql: client.sql,
    feedUrl: env.F1_LIVE_URL,
    onReplay: (sessionKey) => {
      requestTelemetry(db, sessionKey).then(queueTelemetry, (err: unknown) => {
        console.error("could not request telemetry", err);
      });
    },
  });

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
