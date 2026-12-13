import { eq } from "drizzle-orm";
import { createDb, schema } from "@slipstream/db";
import { startBoss } from "./boss.js";
import { EnvError, loadWorkerEnv } from "./env.js";
import { syncCalendar } from "./jobs/syncCalendar.js";
import { syncForecasts } from "./jobs/syncForecasts.js";
import { syncSessionLight } from "./jobs/syncSessionLight.js";
import { syncStandings } from "./jobs/syncStandings.js";
import {
  CALENDAR_CRON,
  FORECASTS_CRON,
  enqueuePostSessionJobs,
  selectForecastMeetings,
} from "./schedule.js";
import { createUpstreamClient } from "./upstream/client.js";

try {
  const env = loadWorkerEnv(process.env);
  const client = createDb(env.DATABASE_URL);
  const { db } = client;
  const boss = await startBoss(env.DATABASE_URL);

  const openf1 = createUpstreamClient({
    name: "openf1",
    baseUrl: "https://api.openf1.org/v1",
    limits: { perSecond: env.OPENF1_RPS, perMinute: env.OPENF1_RPM },
  });
  const jolpica = createUpstreamClient({
    name: "jolpica",
    baseUrl: "https://api.jolpi.ca/ergast/f1",
    limits: { perSecond: env.JOLPICA_RPS, perHour: env.JOLPICA_RPH },
  });
  const openmeteo = createUpstreamClient({
    name: "openmeteo",
    baseUrl: "https://api.open-meteo.com",
    limits: { perSecond: 5 },
  });

  for (const name of ["sync:calendar", "sync:forecasts", "sync:session-light", "sync:standings"]) {
    await boss.createQueue(name);
  }

  // Job functions record ingestion_runs themselves via runJob; handlers rethrow so pg-boss retries.
  await boss.work("sync:calendar", async () => {
    await syncCalendar({ db, openf1, jolpica }, new Date().getUTCFullYear());
    await enqueuePostSessionJobs(db, boss, new Date());
  });
  await boss.work("sync:forecasts", async () => {
    for (const meetingKey of await selectForecastMeetings(db, new Date())) {
      await syncForecasts({ db, openmeteo }, meetingKey);
    }
  });
  await boss.work<{ sessionKey: number }>("sync:session-light", async (jobs) => {
    for (const job of jobs) await syncSessionLight({ db, openf1, jolpica }, job.data.sessionKey);
  });
  await boss.work<{ sessionKey: number }>("sync:standings", async (jobs) => {
    for (const job of jobs) {
      const [row] = await db
        .select({ season: schema.meetings.season, round: schema.meetings.round })
        .from(schema.sessions)
        .innerJoin(schema.meetings, eq(schema.meetings.meetingKey, schema.sessions.meetingKey))
        .where(eq(schema.sessions.sessionKey, job.data.sessionKey));
      if (!row || row.round === null) {
        throw new Error(`no season/round for session ${job.data.sessionKey}`);
      }
      await syncStandings({ db, jolpica }, row.season, row.round);
    }
  });

  await boss.schedule("sync:calendar", CALENDAR_CRON, null, { tz: "UTC" });
  await boss.schedule("sync:forecasts", FORECASTS_CRON, null, { tz: "UTC" });

  const shutdown = (): void => {
    void boss
      .stop()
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
