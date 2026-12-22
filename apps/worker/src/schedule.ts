import { and, asc, eq, gt, inArray, lte, notExists, or, sql } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { schema, type Db } from "@slipstream/db";
import { isDeferred } from "./jobs/runJob.js";

const { sessions, meetings, circuits, ingestionRuns } = schema;

export type QueueAdmin = Pick<PgBoss, "getQueue" | "deleteQueue" | "createQueue" | "updateQueue">;

const BASE_QUEUE_OPTIONS = {
  retryDelay: 300,
  retryBackoff: true,
  retryDelayMax: 3600,
  expireInSeconds: 3600,
};
/** OpenF1 and Jolpica publish a session some hours after it; retry for about half a day. */
const SESSION_QUEUE_OPTIONS = { ...BASE_QUEUE_OPTIONS, retryLimit: 14 };
/** Jolpica publishes a round's standings some hours after the race; retry for ~a day. */
const STANDINGS_QUEUE_OPTIONS = {
  ...BASE_QUEUE_OPTIONS,
  retryLimit: 12,
  retryDelay: 1800,
  retryDelayMax: 7200,
};

/**
 * pg-boss only enforces (name, singleton_key) uniqueness on queues with the "short"
 * (or singleton/stately/exclusive) policy; on the default "standard" policy singletonKey
 * is ignored. Post-session queues therefore use "short" so the daily calendar sync does
 * not re-enqueue jobs that are already waiting. Policy is immutable, so a queue created
 * earlier with another policy is dropped and recreated (its pending jobs are re-enqueued
 * by the next sync:calendar run).
 */
export async function ensureQueues(boss: QueueAdmin): Promise<void> {
  const ensure = async (job: string, policy: "short" | undefined, options: object) => {
    const name = queueName(job);
    const existing = await boss.getQueue(name);
    if (existing && policy && existing.policy !== policy) {
      await boss.deleteQueue(name);
    } else if (existing) {
      await boss.updateQueue(name, options);
      return;
    }
    await boss.createQueue(name, { ...(policy ? { policy } : {}), ...options });
  };
  await ensure("sync:calendar", undefined, BASE_QUEUE_OPTIONS);
  await ensure("sync:forecasts", undefined, BASE_QUEUE_OPTIONS);
  await ensure("sync:session-light", "short", SESSION_QUEUE_OPTIONS);
  await ensure("sync:standings", "short", STANDINGS_QUEUE_OPTIONS);
  await ensure("hydrate:telemetry", "short", { ...BASE_QUEUE_OPTIONS, retryLimit: 3 });
}

export interface PlannedJob {
  name: string;
  data: object;
  startAfter: Date;
}

export interface PostSessionInput {
  sessionKey: number;
  kind: string;
  endsAt: Date;
}

export interface JobSender {
  send(
    name: string,
    data: object,
    options: { startAfter: Date; singletonKey: string },
  ): Promise<unknown>;
}

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

export const CALENDAR_CRON = "0 4 * * *";
export const FORECASTS_CRON = "0 */3 * * *";

/** pg-boss queue names may not contain ":", so job names map to e.g. "sync.calendar". */
export const queueName = (job: string): string => job.replace(/:/g, ".");

export function planPostSessionJobs(session: PostSessionInput): PlannedJob[] {
  const { sessionKey, kind, endsAt } = session;
  const plan: PlannedJob[] = [
    {
      name: "sync:session-light",
      data: { sessionKey },
      startAfter: new Date(endsAt.getTime() + 45 * MIN_MS),
    },
  ];
  if (kind === "race") {
    plan.push({
      name: "sync:standings",
      data: { sessionKey },
      startAfter: new Date(endsAt.getTime() + 75 * MIN_MS),
    });
  }
  return plan;
}

/** How far back a session that was never synced is still picked up. A backfill does the rest. */
const CATCH_UP_MS = 3 * DAY_MS;

/**
 * Enqueues post-session jobs for sessions that have not ended yet, and for recent ones that were
 * never synced, for example because the worker was down. Returns the job count.
 */
export async function enqueuePostSessionJobs(
  db: Db,
  sender: JobSender,
  now: Date,
): Promise<number> {
  const synced = db
    .select()
    .from(ingestionRuns)
    .where(
      and(
        eq(ingestionRuns.job, "sync:session-light"),
        eq(ingestionRuns.status, "succeeded"),
        sql`${ingestionRuns.params} = jsonb_build_object('sessionKey', ${sessions.sessionKey})`,
      ),
    );
  const due = await db
    .select({ sessionKey: sessions.sessionKey, kind: sessions.kind, endsAt: sessions.endsAt })
    .from(sessions)
    .where(
      or(
        gt(sessions.endsAt, now),
        and(gt(sessions.endsAt, new Date(now.getTime() - CATCH_UP_MS)), notExists(synced)),
      ),
    )
    .orderBy(asc(sessions.endsAt));
  let count = 0;
  for (const session of due) {
    for (const job of planPostSessionJobs(session)) {
      await sender.send(queueName(job.name), job.data, {
        startAfter: job.startAfter,
        singletonKey: `${job.name}:${session.sessionKey}`,
      });
      count++;
    }
  }
  return count;
}

/**
 * Meetings worth a forecast: circuit coordinates known, starting within the next 7 days
 * (or already started), and not yet over (latest session end >= now). Soonest first.
 */
export async function selectForecastMeetings(db: Db, now: Date): Promise<number[]> {
  const rows = await db
    .select({ meetingKey: meetings.meetingKey })
    .from(meetings)
    .innerJoin(circuits, eq(circuits.id, meetings.circuitId))
    .innerJoin(sessions, eq(sessions.meetingKey, meetings.meetingKey))
    .where(
      and(
        sql`${circuits.lat} is not null`,
        sql`${circuits.lng} is not null`,
        lte(meetings.dateStart, new Date(now.getTime() + 7 * DAY_MS)),
      ),
    )
    .groupBy(meetings.meetingKey, meetings.dateStart)
    .having(sql`max(${sessions.endsAt}) >= ${now.toISOString()}`)
    .orderBy(asc(meetings.dateStart));
  return rows.map((r) => r.meetingKey);
}

/**
 * Re-sends a job that deferred itself (live window). Called from inside the handler, so the
 * current job is active and the "short" policy admits a new created job with the same key.
 */
export async function requeueDeferred(
  sender: JobSender,
  job: string,
  data: object,
  key: string,
  result: unknown,
): Promise<boolean> {
  if (!isDeferred(result)) return false;
  await sender.send(queueName(job), data, { startAfter: result.deferredUntil, singletonKey: key });
  return true;
}

/** Enqueues hydration for every session the API marked, or that a stopped worker left behind. */
export async function enqueueTelemetry(db: Db, sender: JobSender, now: Date): Promise<number> {
  const waiting = await db
    .select({ sessionKey: sessions.sessionKey })
    .from(sessions)
    .where(inArray(sessions.telemetryStatus, ["queued", "hydrating"]));
  for (const { sessionKey } of waiting) {
    await sender.send(
      queueName("hydrate:telemetry"),
      { sessionKey },
      { startAfter: now, singletonKey: `hydrate:telemetry:${sessionKey}` },
    );
  }
  return waiting.length;
}

/** Enqueues sync:session-light (now) for every session of the meeting that owns `sessionKey`. */
export async function enqueueMeetingSessionLight(
  db: Db,
  sender: JobSender,
  sessionKey: number,
  now: Date,
): Promise<number> {
  const [own] = await db
    .select({ meetingKey: sessions.meetingKey })
    .from(sessions)
    .where(eq(sessions.sessionKey, sessionKey));
  if (!own) return 0;
  const all = await db
    .select({ sessionKey: sessions.sessionKey })
    .from(sessions)
    .where(eq(sessions.meetingKey, own.meetingKey));
  for (const s of all) {
    await sender.send(
      queueName("sync:session-light"),
      { sessionKey: s.sessionKey },
      {
        startAfter: now,
        singletonKey: `sync:session-light:${s.sessionKey}`,
      },
    );
  }
  return all.length;
}
