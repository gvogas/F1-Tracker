import { and, asc, between, gt } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { schema, type Db } from "@slipstream/db";

const { sessions, meetings } = schema;

export type QueueAdmin = Pick<PgBoss, "getQueue" | "deleteQueue" | "createQueue">;

/**
 * pg-boss only enforces (name, singleton_key) uniqueness on queues with the "short"
 * (or singleton/stately/exclusive) policy; on the default "standard" policy singletonKey
 * is ignored. Post-session queues therefore use "short" so the daily calendar sync does
 * not re-enqueue jobs that are already waiting. Policy is immutable, so a queue created
 * earlier with another policy is dropped and recreated (its pending jobs are re-enqueued
 * by the next sync:calendar run).
 */
export async function ensureQueues(boss: QueueAdmin): Promise<void> {
  for (const job of ["sync:calendar", "sync:forecasts"]) await boss.createQueue(queueName(job));
  for (const job of ["sync:session-light", "sync:standings"]) {
    const name = queueName(job);
    const existing = await boss.getQueue(name);
    if (existing && existing.policy !== "short") await boss.deleteQueue(name);
    await boss.createQueue(name, { policy: "short" });
  }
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

/** Enqueues post-session jobs for sessions that have not ended yet; returns the job count. */
export async function enqueuePostSessionJobs(
  db: Db,
  sender: JobSender,
  now: Date,
): Promise<number> {
  const future = await db
    .select({ sessionKey: sessions.sessionKey, kind: sessions.kind, endsAt: sessions.endsAt })
    .from(sessions)
    .where(gt(sessions.endsAt, now))
    .orderBy(asc(sessions.endsAt));
  let count = 0;
  for (const session of future) {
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

/** Meeting keys whose date_start falls within [now, now + 7 days], soonest first. */
export async function selectForecastMeetings(db: Db, now: Date): Promise<number[]> {
  const rows = await db
    .select({ meetingKey: meetings.meetingKey })
    .from(meetings)
    .where(and(between(meetings.dateStart, now, new Date(now.getTime() + 7 * DAY_MS))))
    .orderBy(asc(meetings.dateStart));
  return rows.map((r) => r.meetingKey);
}
