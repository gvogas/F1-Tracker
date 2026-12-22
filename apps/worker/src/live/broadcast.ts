import { and, asc, desc, eq, exists, lte } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import {
  buildTimeline,
  firstAfter,
  isDnf,
  liveReducer,
  type LiveState,
  type TimedEvent,
  type Timeline,
} from "@slipstream/shared";
import type { Publisher } from "./publisher.js";
import { sleep } from "./sleep.js";

const {
  drivers,
  laps,
  meetings,
  pitStops,
  raceControl,
  results,
  sessionEntries,
  sessions,
  stints,
  teams,
  timingSamples,
  weather,
} = schema;

const TICK_MS = 500;
/** An empty batch this often keeps listeners' clocks right when nothing happens. */
export const KEEPALIVE_MS = 5_000;

/** The latest finished race with laps stored, or null. */
export async function findLatestRace(db: Db, now: Date): Promise<number | null> {
  const [row] = await db
    .select({ sessionKey: sessions.sessionKey })
    .from(sessions)
    .where(
      and(
        eq(sessions.kind, "race"),
        lte(sessions.endsAt, now),
        exists(db.select().from(laps).where(eq(laps.sessionKey, sessions.sessionKey))),
      ),
    )
    .orderBy(desc(sessions.startsAt))
    .limit(1);
  return row?.sessionKey ?? null;
}

/** Everything stored about a session as one ordered list of events. */
export async function loadTimeline(
  db: Db,
  sessionKey: number,
): Promise<Pick<Timeline, "start" | "end" | "initial" | "events">> {
  const [session] = await db
    .select({ session: sessions, meeting: meetings })
    .from(sessions)
    .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
    .where(eq(sessions.sessionKey, sessionKey));
  if (!session) throw new Error(`unknown session ${sessionKey}`);
  const of = <T extends { sessionKey: typeof laps.sessionKey }>(table: T) =>
    eq(table.sessionKey, sessionKey);

  const entries = await db
    .select({ driverNumber: sessionEntries.driverNumber, driver: drivers, team: teams })
    .from(sessionEntries)
    .innerJoin(drivers, eq(drivers.id, sessionEntries.driverId))
    .innerJoin(teams, eq(teams.id, sessionEntries.teamId))
    .where(eq(sessionEntries.sessionKey, sessionKey))
    .orderBy(asc(sessionEntries.driverNumber));
  const outcome = await db
    .select({ driverId: results.driverId, status: results.status })
    .from(results)
    .where(eq(results.sessionKey, sessionKey));

  const timeline = buildTimeline({
    mode: "replay",
    session: { ...session.session, meeting: toMeeting(session.meeting) },
    entries: entries.map(({ driverNumber, driver, team }) => ({
      driverNumber,
      driver: toDriver(driver),
      team,
    })),
    laps: await db.select().from(laps).where(of(laps)),
    stints: await db.select().from(stints).where(eq(stints.sessionKey, sessionKey)),
    pitStops: await db.select().from(pitStops).where(eq(pitStops.sessionKey, sessionKey)),
    raceControl: await db.select().from(raceControl).where(eq(raceControl.sessionKey, sessionKey)),
    weather: await db.select().from(weather).where(eq(weather.sessionKey, sessionKey)),
    retired: outcome.filter((r) => isDnf(r.status)).map((r) => r.driverId),
  });
  const samples = await db
    .select()
    .from(timingSamples)
    .where(eq(timingSamples.sessionKey, sessionKey))
    .orderBy(asc(timingSamples.at), asc(timingSamples.id));
  const timing = samples.map(
    ({ at, driverId, position, gapToLeaderMs, gapToLeaderLaps, intervalMs, intervalLaps }) =>
      ({
        at: at.getTime(),
        event: {
          type: "timing",
          driverId,
          position,
          gapToLeaderMs,
          gapToLeaderLaps,
          intervalMs,
          intervalLaps,
        },
      }) satisfies TimedEvent,
  );
  return {
    start: timeline.start,
    end: timeline.end,
    initial: timeline.initial,
    events: [...timeline.events, ...timing].sort((a, b) => a.at - b.at),
  };
}

const toDriver = ({ id, code, firstName, lastName, headshotUrl }: typeof drivers.$inferSelect) => ({
  id,
  code,
  firstName,
  lastName,
  headshotUrl,
});
const toMeeting = ({ meetingKey, season, round, name }: typeof meetings.$inferSelect) => ({
  meetingKey,
  season,
  round,
  name,
});

export interface BroadcastDeps {
  db: Db;
  publisher: Publisher;
  signal: AbortSignal;
  now?: () => number;
  tickMs?: number;
}

/**
 * Plays a stored session at 1× on a loop until aborted. The playhead comes from the wall
 * clock alone, so a restarted worker carries on where the broadcast would have been. Every
 * lap of the loop reads the session again: a sync may have replaced its rows.
 */
export async function runReplayBroadcast(deps: BroadcastDeps, sessionKey: number): Promise<void> {
  while (!deps.signal.aborted) await playToEnd(deps, sessionKey);
}

async function playToEnd(
  { db, publisher, signal, now = Date.now, tickMs = TICK_MS }: BroadcastDeps,
  sessionKey: number,
): Promise<void> {
  const { start, end, initial, events } = await loadTimeline(db, sessionKey);
  const playhead = () => start + (now() % (end - start));

  if (signal.aborted) return;
  let at = playhead();
  let index = firstAfter(events, at);
  const state = liveReducer(initial, {
    at,
    events: events.slice(0, index).map((e) => e.event),
  }) as LiveState;
  await publisher.publish(at, [{ type: "reset", state }]);
  let published = at;
  while (!signal.aborted) {
    await sleep(tickMs, signal);
    if (signal.aborted) return;
    const t = playhead();
    if (t < at) return;
    const next = firstAfter(events, t);
    if (next > index || t - published >= KEEPALIVE_MS) {
      await publisher.publish(
        t,
        events.slice(index, next).map((e) => e.event),
      );
      published = t;
    }
    index = next;
    at = t;
  }
}
