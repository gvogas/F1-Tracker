import { and, asc, between, gt } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";

const { sessions, meetings } = schema;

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
      await sender.send(job.name, job.data, {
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
