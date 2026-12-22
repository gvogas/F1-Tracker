import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { schema } from "@slipstream/db";
import {
  LapDto,
  PitStopDto,
  RaceControlDto,
  ResultDto,
  SessionDetailDto,
  StintDto,
  TimingWindowDto,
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
  circuits,
  drivers,
  laps,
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

export const MAX_TIMING_WINDOW_MS = 30 * 60_000;

const TimingQuery = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine(
    ({ from, to }) => {
      const span = Date.parse(to) - Date.parse(from);
      return span > 0 && span <= MAX_TIMING_WINDOW_MS;
    },
    { path: ["to"], message: "must be after `from`, and at most 30 minutes later" },
  );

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
      // telemetryStatus changes whenever someone replays a session, so never cache for long.
      cacheFor(reply, false);
      return {
        ...toSessionSummary(row.session),
        telemetryStatus: row.session.telemetryStatus,
        meeting: toMeetingSummary(row.meeting),
        circuit: toCircuit(row.circuit),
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
  done();
};
