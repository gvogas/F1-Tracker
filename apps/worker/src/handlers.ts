import { eq } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import { hydrateTelemetry } from "./jobs/hydrateTelemetry.js";
import { syncCalendar } from "./jobs/syncCalendar.js";
import { syncForecasts } from "./jobs/syncForecasts.js";
import { syncSessionLight } from "./jobs/syncSessionLight.js";
import { syncStandings } from "./jobs/syncStandings.js";
import {
  enqueueMeetingSessionLight,
  enqueuePostSessionJobs,
  requeueDeferred,
  selectForecastMeetings,
  type JobSender,
} from "./schedule.js";
import type { UpstreamClient } from "./upstream/client.js";
import { memoizeClient } from "./upstream/memo.js";
import { consoleLogger, isIncomplete, type Logger } from "./jobs/runJob.js";

export interface HandlerDeps {
  db: Db;
  sender: JobSender;
  openf1: UpstreamClient;
  jolpica: UpstreamClient;
  openmeteo: UpstreamClient;
  log?: Logger;
}

export async function handleCalendar(deps: HandlerDeps, now = new Date()): Promise<void> {
  const { db, sender, openf1, jolpica, log } = deps;
  const result = await syncCalendar(
    { db, openf1, jolpica, ...(log ? { log } : {}) },
    now.getUTCFullYear(),
  );
  if (await requeueDeferred(sender, "sync:calendar", {}, "sync:calendar", result)) return;
  // From November, also pick up next season's calendar as it is published.
  if (now.getUTCMonth() >= 10) {
    const next = now.getUTCFullYear() + 1;
    try {
      await syncCalendar({ db, openf1, jolpica, ...(log ? { log } : {}) }, next);
    } catch (err) {
      (log ?? consoleLogger).error(`sync:calendar failed for next season ${next}`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  await enqueuePostSessionJobs(db, sender, now);
}

export async function handleSessionLight(
  deps: HandlerDeps,
  jobs: Array<{ data: { sessionKey: number } }>,
): Promise<void> {
  const { db, sender, openf1, log } = deps;
  // Fresh memo per batch: no staleness across jobs, still dedupes season/round reads within one.
  const jolpica = memoizeClient(deps.jolpica);
  const incomplete: string[] = [];
  for (const job of jobs) {
    const { sessionKey } = job.data;
    const result = await syncSessionLight(
      { db, openf1, jolpica, ...(log ? { log } : {}) },
      sessionKey,
    );
    await requeueDeferred(
      sender,
      "sync:session-light",
      { sessionKey },
      `sync:session-light:${sessionKey}`,
      result,
    );
    if (isIncomplete(result)) incomplete.push(result.incomplete);
  }
  // Throw so pg-boss retries with backoff; the data written so far stays.
  if (incomplete.length > 0) throw new Error(incomplete.join("; "));
}

export async function handleStandings(
  deps: HandlerDeps,
  jobs: Array<{ data: { sessionKey: number } }>,
  now = new Date(),
): Promise<void> {
  const { db, sender, jolpica, log } = deps;
  for (const job of jobs) {
    const { sessionKey } = job.data;
    const [row] = await db
      .select({ season: schema.meetings.season, round: schema.meetings.round })
      .from(schema.sessions)
      .innerJoin(schema.meetings, eq(schema.meetings.meetingKey, schema.sessions.meetingKey))
      .where(eq(schema.sessions.sessionKey, sessionKey));
    if (!row || row.round === null) throw new Error(`no season/round for session ${sessionKey}`);
    // Throws (retryable) until Jolpica has published this round.
    await syncStandings({ db, jolpica, ...(log ? { log } : {}) }, row.season, row.round, {
      requirePublished: true,
    });
    // Results are final now: re-resolve every session of the weekend against the published round.
    await enqueueMeetingSessionLight(db, sender, sessionKey, now);
  }
}

export async function handleTelemetry(
  deps: HandlerDeps & { budgetMb: number },
  jobs: Array<{ data: { sessionKey: number } }>,
): Promise<void> {
  const { db, sender, openf1, budgetMb, log } = deps;
  for (const { data } of jobs) {
    const { sessionKey } = data;
    const result = await hydrateTelemetry(
      { db, openf1, budgetMb, ...(log ? { log } : {}) },
      sessionKey,
    );
    const key = `hydrate:telemetry:${sessionKey}`;
    await requeueDeferred(sender, "hydrate:telemetry", { sessionKey }, key, result);
  }
}

/** Per-meeting isolation; fails the job only when every attempted meeting failed. */
export async function handleForecasts(
  deps: HandlerDeps,
  now = new Date(),
  sync: typeof syncForecasts = syncForecasts,
): Promise<{ ok: number; failed: number }> {
  const { db, openmeteo, log } = deps;
  let ok = 0;
  let failed = 0;
  let lastError: unknown;
  for (const meetingKey of await selectForecastMeetings(db, now)) {
    try {
      await sync({ db, openmeteo, ...(log ? { log } : {}) }, meetingKey);
      ok++;
    } catch (err) {
      failed++;
      lastError = err;
      (log ?? consoleLogger).error(`sync:forecasts failed for meeting ${meetingKey}`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  if (ok === 0 && failed > 0) throw lastError;
  return { ok, failed };
}
