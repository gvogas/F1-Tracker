import { and, desc, eq, gte, isNotNull, lte } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import {
  resolveEntries,
  type LiveEvent,
  type LiveState,
  type OpenF1Entry,
} from "@slipstream/shared";
import type { Logger } from "../jobs/runJob.js";
import { KEEPALIVE_MS } from "./broadcast.js";
import { TOPICS, createF1Adapter, type F1Adapter, type LiveEntry } from "./f1Adapter.js";
import type { Publisher } from "./publisher.js";
import { createRecorder } from "./recorder.js";
import { connectFeed } from "./signalr.js";
import { sleep } from "./sleep.js";

const { drivers, meetings, sessionEntries, sessions, teams } = schema;

/** Changes are grouped for this long, so one publish carries all of them. */
const FLUSH_MS = 250;
const MAX_BACKOFF_MS = 30_000;
/** Failed connections in a row before the caller should show something else. */
const GIVE_UP_AFTER = 5;

export interface LiveSessionDeps {
  db: Db;
  publisher: Publisher;
  url: string;
  signal: AbortSignal;
  log: Logger;
  backoffMs?: number;
}

/**
 * Matches the feed's car numbers to our drivers through everyone who has driven this season or
 * last: in the first weekend of a season nobody has yet.
 * A car that cannot be matched is left out rather than guessed.
 */
export async function resolveLiveEntries(
  db: Db,
  season: number,
  driverList: unknown,
  log: Logger,
): Promise<LiveEntry[]> {
  const known = await db
    .selectDistinctOn([sessionEntries.driverId], {
      driverNumber: sessionEntries.driverNumber,
      driver: drivers,
      team: teams,
    })
    .from(sessionEntries)
    .innerJoin(sessions, eq(sessions.sessionKey, sessionEntries.sessionKey))
    .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
    .innerJoin(drivers, eq(drivers.id, sessionEntries.driverId))
    .innerJoin(teams, eq(teams.id, sessionEntries.teamId))
    .where(
      and(
        gte(meetings.season, season - 1),
        lte(meetings.season, season),
        isNotNull(meetings.round),
      ),
    )
    .orderBy(sessionEntries.driverId, desc(sessions.startsAt));

  const allTeams = await db.select().from(teams);

  const cars = Object.values((driverList ?? {}) as Record<string, unknown>).flatMap(
    (d): OpenF1Entry[] => {
      if (typeof d !== "object" || d === null) return [];
      const { RacingNumber, LastName, TeamName } = d as Record<string, unknown>;
      return typeof RacingNumber === "string" && typeof LastName === "string"
        ? [
            {
              driver_number: Number(RacingNumber),
              last_name: LastName,
              team_name: typeof TeamName === "string" ? TeamName : "",
            },
          ]
        : [];
    },
  );
  const { resolved, unresolved } = resolveEntries({
    openf1: cars,
    jolpica: known.map((k) => ({
      driverId: k.driver.id,
      familyName: k.driver.lastName,
      number: String(k.driverNumber),
      constructorId: k.team.id,
    })),
    teams: allTeams,
  });
  if (unresolved.length > 0) {
    log.warn("live: cars left out because no driver matched", {
      cars: unresolved.map((u) => u.driver_number),
    });
  }
  const byId = new Map(known.map((k) => [k.driver.id, k]));
  return resolved.map(({ driver_number, driver_id, team_id }) => {
    const { driver, team: last } = byId.get(driver_id)!;
    const team = allTeams.find((t) => t.id === team_id) ?? last;
    const { id, code, firstName, lastName, headshotUrl } = driver;
    return {
      driverNumber: driver_number,
      driver: { id, code, firstName, lastName, headshotUrl },
      team,
    };
  });
}

/**
 * Follows a live session until aborted, reconnecting with backoff. Resolves with "failed"
 * when the feed cannot be reached, so the caller can fall back to a replay.
 */
export async function runLiveSession(
  deps: LiveSessionDeps,
  sessionKey: number,
): Promise<"stopped" | "failed"> {
  const { db, publisher, url, signal, log, backoffMs = 1_000 } = deps;
  const [row] = await db
    .select({ session: sessions, meeting: meetings })
    .from(sessions)
    .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
    .where(eq(sessions.sessionKey, sessionKey));
  if (!row) throw new Error(`unknown session ${sessionKey}`);
  const session: LiveState["session"] = {
    sessionKey,
    kind: row.session.kind,
    name: row.session.name,
    meeting: {
      meetingKey: row.meeting.meetingKey,
      season: row.meeting.season,
      round: row.meeting.round,
      name: row.meeting.name,
    },
  };

  for (let failures = 0; !signal.aborted;) {
    let adapter: F1Adapter | null = null;
    let record: Awaited<ReturnType<typeof createRecorder>> | null = null;
    // Updates that arrive while the first state is still being set up wait here.
    let early: Array<[topic: string, data: unknown, at: number]> = [];
    let pending: LiveEvent[] = [];
    let pendingAt = 0;
    // Feed time of the last news, and when that was by our own clock.
    let heard = { at: 0, wall: 0 };
    let publishedAt = 0;
    const connection = new AbortController();
    let failure: Error | null = null;

    const store = async (at: number, events: LiveEvent[]) => {
      await publisher.publish(at, events);
      const { state } = publisher;
      if (!state || !record) return;
      try {
        await record(events, state);
      } catch (err) {
        log.error("live: could not record", { error: String(err) });
      }
    };
    const setUp = async (topics: Record<string, unknown>) => {
      const info = topics["SessionInfo"] as { Key?: unknown } | undefined;
      if (typeof info?.Key === "number" && info.Key !== sessionKey) {
        throw new Error(`the feed is on session ${info.Key}, not ${sessionKey}`);
      }
      const entries = await resolveLiveEntries(db, row.meeting.season, topics["DriverList"], log);
      if (entries.length === 0) throw new Error("the feed lists no driver we know");
      record = await createRecorder(db, sessionKey, entries);
      const next = createF1Adapter(session, entries);
      const at = Date.now();
      await store(at, next.start(topics, at));
      for (const args of early) pending.push(...next.update(...args));
      pendingAt = early.at(-1)?.[2] ?? at;
      early = [];
      heard = { at: pendingAt, wall: performance.now() };
      publishedAt = heard.wall;
      adapter = next;
      failures = 0;
      log.info("live: following", { sessionKey, cars: entries.length });
    };

    let writing = Promise.resolve();
    const flush = setInterval(() => {
      const now = performance.now();
      // Browsers take silence for a broken connection, so a quiet feed is passed on as such.
      if (pending.length === 0 && (!adapter || now - publishedAt < KEEPALIVE_MS)) return;
      const events = pending;
      const at = events.length > 0 ? pendingAt : heard.at + (now - heard.wall);
      pending = [];
      publishedAt = now;
      writing = writing.then(() => store(at, events));
    }, FLUSH_MS);

    try {
      await connectFeed({
        url,
        topics: TOPICS,
        signal: AbortSignal.any([signal, connection.signal]),
        onInitial: (topics) => {
          writing = setUp(topics).catch((err: unknown) => {
            failure = err instanceof Error ? err : new Error(String(err));
            connection.abort();
          });
        },
        onUpdate: (topic, data, at) => {
          if (!adapter) {
            early.push([topic, data, at]);
            return;
          }
          pending.push(...adapter.update(topic, data, at));
          pendingAt = at;
          heard = { at, wall: performance.now() };
        },
      });
      if (failure) throw failure as Error;
    } catch (err) {
      if (signal.aborted) break;
      failures++;
      log.warn("live: connection lost", { sessionKey, failures, error: String(err) });
      if (failures >= GIVE_UP_AFTER) return "failed";
    } finally {
      clearInterval(flush);
      await writing;
    }
    await sleep(Math.min(backoffMs * 2 ** Math.max(0, failures - 1), MAX_BACKOFF_MS), signal);
  }
  return "stopped";
}
