import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { TELEMETRY_CHANNEL, schema } from "@slipstream/db";
import {
  CHUNK_MS,
  LapDto,
  PitStopDto,
  RaceControlDto,
  ResultDto,
  SessionDetailDto,
  StintDto,
  TelemetryPendingDto,
  TelemetryWindowDto,
  TimingWindowDto,
  TrackTransformDto,
  WeatherSampleDto,
  type TimingSample,
} from "@slipstream/shared";
import {
  NotFoundError,
  SessionParams,
  cacheFor,
  isSettled,
  notFound,
  type RouteDeps,
} from "../http.js";
import { toCircuit, toDriverRef, toMeetingSummary, toSessionSummary, toTeamRef } from "../refs.js";
import { loadResults } from "../results.js";

const {
  carChunks,
  circuits,
  drivers,
  laps,
  locationChunks,
  meetings,
  pitStops,
  raceControl,
  sessionEntries,
  sessions,
  stints,
  teams,
  timingSamples,
  weather,
} = schema;

/** Well before any data, and well within what Postgres can store. */
const EARLIEST = Date.UTC(2000, 0);
export const MAX_WINDOW_MS = 30 * 60_000;
/** How long a failed hydration rests before another request may retry it. */
const RETRY_FAILED_MS = 10 * 60_000;
/** `last_accessed_at` only orders evictions, so it need not be exact. */
const TOUCH_MS = 60_000;

const window = <T extends z.ZodRawShape>(extra: T) =>
  z
    .object({
      from: z.iso.datetime({ offset: true }),
      to: z.iso.datetime({ offset: true }),
      ...extra,
    })
    .refine(
      (query) => {
        const { from, to } = query as { from: string; to: string };
        const span = Date.parse(to) - Date.parse(from);
        return Date.parse(from) >= EARLIEST && span > 0 && span <= MAX_WINDOW_MS;
      },
      { path: ["to"], message: "must be after `from`, and at most 30 minutes later" },
    );
const TimingQuery = window({});
const TelemetryQuery = window({
  kind: z.enum(["location", "car"]),
  /** Comma-separated driver ids; everyone when left out. */
  drivers: z
    .string()
    .max(1_000)
    .regex(/^[\w,-]*$/)
    .optional(),
});

const toSample = (r: typeof timingSamples.$inferSelect): TimingSample => ({
  at: r.at.toISOString(),
  driverId: r.driverId,
  position: r.position,
  gapToLeaderMs: r.gapToLeaderMs,
  gapToLeaderLaps: r.gapToLeaderLaps,
  intervalMs: r.intervalMs,
  intervalLaps: r.intervalLaps,
});

export const sessionRoutes: FastifyPluginCallbackZod<RouteDeps> = (app, { db, now }, done) => {
  /** 404s for an unknown session, otherwise says whether its data is settled. */
  async function sessionIsSettled(sessionKey: number): Promise<boolean> {
    const [row] = await db
      .select({ endsAt: sessions.endsAt })
      .from(sessions)
      .where(eq(sessions.sessionKey, sessionKey));
    if (!row) throw new NotFoundError(`No session ${sessionKey}`);
    return isSettled(row.endsAt, now());
  }

  /** Loads a list for a known session and sets its cache headers. */
  async function list<T>(
    reply: FastifyReply,
    sessionKey: number,
    load: () => PromiseLike<T[]>,
  ): Promise<T[]> {
    const settled = await sessionIsSettled(sessionKey);
    const rows = await load();
    cacheFor(reply, settled && rows.length > 0);
    return rows;
  }

  const options = <T extends z.ZodType>(summary: string, body: T) => ({
    schema: {
      tags: ["sessions"],
      summary,
      params: SessionParams,
      response: { 200: body, ...notFound },
    },
  });

  app.get(
    "/sessions/:sessionKey",
    options("A session with its meeting, circuit and entries", SessionDetailDto),
    async (req, reply) => {
      const { sessionKey } = req.params;
      const [row] = await db
        .select({ session: sessions, meeting: meetings, circuit: circuits })
        .from(sessions)
        .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
        .leftJoin(circuits, eq(circuits.id, meetings.circuitId))
        .where(eq(sessions.sessionKey, sessionKey));
      if (!row) throw new NotFoundError(`No session ${sessionKey}`);
      const entries = await db
        .select({ driverNumber: sessionEntries.driverNumber, driver: drivers, team: teams })
        .from(sessionEntries)
        .innerJoin(drivers, eq(drivers.id, sessionEntries.driverId))
        .innerJoin(teams, eq(teams.id, sessionEntries.teamId))
        .where(eq(sessionEntries.sessionKey, sessionKey))
        .orderBy(asc(sessionEntries.driverNumber));
      const transform = TrackTransformDto.safeParse(row.circuit?.openf1Transform);
      // telemetryStatus changes whenever someone replays a session, so never cache for long.
      cacheFor(reply, false);
      return {
        ...toSessionSummary(row.session),
        telemetryStatus: row.session.telemetryStatus,
        meeting: toMeetingSummary(row.meeting),
        circuit: toCircuit(row.circuit),
        start: transform.success
          ? { fraction: transform.data.startFraction, reversed: transform.data.reversed }
          : null,
        entries: entries.map((e) => ({
          driverNumber: e.driverNumber,
          driver: toDriverRef(e.driver),
          team: toTeamRef(e.team),
        })),
      };
    },
  );

  app.get(
    "/sessions/:sessionKey/laps",
    options("Every lap, by driver and lap number", z.array(LapDto)),
    async (req, reply) => {
      const { sessionKey } = req.params;
      const rows = await list(reply, sessionKey, () =>
        db
          .select()
          .from(laps)
          .where(eq(laps.sessionKey, sessionKey))
          .orderBy(asc(laps.driverId), asc(laps.lapNumber)),
      );
      return rows.map(({ startedAt, ...lap }) => ({
        ...lap,
        startedAt: startedAt?.toISOString() ?? null,
      }));
    },
  );

  app.get(
    "/sessions/:sessionKey/stints",
    options("Tyre stints, by driver", z.array(StintDto)),
    async (req, reply) => {
      const { sessionKey } = req.params;
      const rows = await list(reply, sessionKey, () =>
        db
          .select()
          .from(stints)
          .where(eq(stints.sessionKey, sessionKey))
          .orderBy(asc(stints.driverId), asc(stints.stintNumber)),
      );
      return rows;
    },
  );

  app.get(
    "/sessions/:sessionKey/pit-stops",
    options("Pit stops, by driver", z.array(PitStopDto)),
    async (req, reply) => {
      const { sessionKey } = req.params;
      const rows = await list(reply, sessionKey, () =>
        db
          .select()
          .from(pitStops)
          .where(eq(pitStops.sessionKey, sessionKey))
          .orderBy(asc(pitStops.driverId), asc(pitStops.lapNumber)),
      );
      return rows.map(({ at, ...stop }) => ({
        ...stop,
        at: at?.toISOString() ?? null,
      }));
    },
  );

  app.get(
    "/sessions/:sessionKey/race-control",
    options("Race control messages, oldest first", z.array(RaceControlDto)),
    async (req, reply) => {
      const { sessionKey } = req.params;
      const rows = await list(reply, sessionKey, () =>
        db
          .select()
          .from(raceControl)
          .where(eq(raceControl.sessionKey, sessionKey))
          .orderBy(asc(raceControl.at), asc(raceControl.id)),
      );
      return rows.map(({ at, ...message }) => ({
        ...message,
        at: at.toISOString(),
      }));
    },
  );

  app.get(
    "/sessions/:sessionKey/weather",
    options("Trackside weather, oldest first", z.array(WeatherSampleDto)),
    async (req, reply) => {
      const { sessionKey } = req.params;
      const rows = await list(reply, sessionKey, () =>
        db
          .select()
          .from(weather)
          .where(eq(weather.sessionKey, sessionKey))
          .orderBy(asc(weather.at), asc(weather.id)),
      );
      return rows.map(({ at, ...sample }) => ({
        ...sample,
        at: at.toISOString(),
      }));
    },
  );

  app.get(
    "/sessions/:sessionKey/results",
    options("Classification, best first (race, sprint and qualifying)", z.array(ResultDto)),
    async (req, reply) => {
      const { sessionKey } = req.params;
      return list(reply, sessionKey, () => loadResults(db, sessionKey));
    },
  );

  app.get(
    "/sessions/:sessionKey/timing",
    {
      schema: {
        tags: ["sessions"],
        summary: "Timing tower samples for a window of at most 30 minutes",
        params: SessionParams,
        querystring: TimingQuery,
        response: { 200: TimingWindowDto, ...notFound },
      },
    },
    async (req, reply) => {
      const { sessionKey } = req.params;
      const from = new Date(req.query.from);
      const to = new Date(req.query.to);
      const settled = await sessionIsSettled(sessionKey);
      const ofSession = eq(timingSamples.sessionKey, sessionKey);
      const [initial, samples] = await Promise.all([
        db
          .selectDistinctOn([timingSamples.driverId])
          .from(timingSamples)
          .where(and(ofSession, lt(timingSamples.at, from)))
          .orderBy(timingSamples.driverId, desc(timingSamples.at), desc(timingSamples.id)),
        db
          .select()
          .from(timingSamples)
          .where(and(ofSession, gte(timingSamples.at, from), lt(timingSamples.at, to)))
          .orderBy(asc(timingSamples.at), asc(timingSamples.id)),
      ]);
      cacheFor(reply, settled && initial.length + samples.length > 0);
      return { initial: initial.map(toSample), samples: samples.map(toSample) };
    },
  );

  /**
   * Telemetry is fetched the first time someone replays a session. The request is a status on
   * the session itself, which the worker picks up; the notification only saves it waiting.
   */
  app.get(
    "/sessions/:sessionKey/telemetry",
    {
      schema: {
        tags: ["sessions"],
        summary: "Packed GPS or car data for a window of at most 30 minutes",
        description:
          "Answers 202 with a status until the telemetry is stored, and starts fetching it when needed. Chunks overlap the edges of the window, so neighbouring windows can share one.",
        params: SessionParams,
        querystring: TelemetryQuery,
        response: { 200: TelemetryWindowDto, 202: TelemetryPendingDto, ...notFound },
      },
    },
    async (req, reply) => {
      const { sessionKey } = req.params;
      const at = now();
      const [row] = await db
        .select({ session: sessions, transform: circuits.openf1Transform })
        .from(sessions)
        .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
        .leftJoin(circuits, eq(circuits.id, meetings.circuitId))
        .where(eq(sessions.sessionKey, sessionKey));
      if (!row) throw new NotFoundError(`No session ${sessionKey}`);
      const { telemetryStatus: status, lastAccessedAt, endsAt } = row.session;
      const sinceAccess = lastAccessedAt ? at.getTime() - lastAccessedAt.getTime() : Infinity;

      if (status !== "ready") {
        void reply.header("cache-control", "no-store").code(202);
        if (status === "queued" || status === "hydrating") return { status };
        if (status === "failed" && sinceAccess < RETRY_FAILED_MS) return { status };
        const [entry] = await db
          .select({ driverId: sessionEntries.driverId })
          .from(sessionEntries)
          .where(eq(sessionEntries.sessionKey, sessionKey))
          .limit(1);
        if (endsAt > at || !entry) return { status: "unavailable" as const };
        // Only one of several simultaneous requests changes the status, and it alone notifies.
        const queued = await db
          .update(sessions)
          .set({ telemetryStatus: "queued", lastAccessedAt: at })
          .where(and(eq(sessions.sessionKey, sessionKey), eq(sessions.telemetryStatus, status)))
          .returning({ sessionKey: sessions.sessionKey });
        if (queued.length > 0) {
          await db.execute(sql`select pg_notify(${TELEMETRY_CHANNEL}, ${String(sessionKey)})`);
        }
        return { status: "queued" as const };
      }

      if (sinceAccess > TOUCH_MS) {
        await db
          .update(sessions)
          .set({ lastAccessedAt: at })
          .where(eq(sessions.sessionKey, sessionKey));
      }
      const from = new Date(Date.parse(req.query.from) - CHUNK_MS);
      const to = new Date(req.query.to);
      const ids = req.query.drivers?.split(",");
      const load = <T extends typeof locationChunks | typeof carChunks>(table: T) =>
        and(
          eq(table.sessionKey, sessionKey),
          gte(table.t0, from),
          lt(table.t0, to),
          ids ? inArray(table.driverId, ids) : undefined,
        );
      const wantsCar = req.query.kind === "car";
      const location = wantsCar
        ? []
        : await db
            .select()
            .from(locationChunks)
            .where(load(locationChunks))
            .orderBy(asc(locationChunks.driverId), asc(locationChunks.t0));
      const car = wantsCar
        ? await db
            .select()
            .from(carChunks)
            .where(load(carChunks))
            .orderBy(asc(carChunks.driverId), asc(carChunks.t0))
        : [];
      const transform = TrackTransformDto.safeParse(row.transform);
      cacheFor(reply, isSettled(endsAt, at) && location.length + car.length > 0);
      return {
        status: "ready" as const,
        transform: transform.success ? transform.data : null,
        location: location.map(({ t0, ...c }) => ({ ...c, t0: t0.toISOString() })),
        car: car.map(({ t0, ...c }) => ({ ...c, t0: t0.toISOString() })),
      };
    },
  );
  done();
};
