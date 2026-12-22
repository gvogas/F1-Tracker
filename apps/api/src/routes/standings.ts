import { and, asc, eq } from "drizzle-orm";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { schema } from "@slipstream/db";
import {
  ConstructorStandingsDto,
  DriverStandingsDto,
  SeasonRacesDto,
  type SeasonRaces,
} from "@slipstream/shared";
import { SeasonParams, badRequest, cacheFor, type RouteDeps } from "../http.js";
import { toMeetingSummary } from "../refs.js";
import { loadConstructorStandings, loadDriverStandings } from "../standings.js";

const { meetings, results, sessions } = schema;

export const standingsRoutes: FastifyPluginCallbackZod<RouteDeps> = (app, { db, now }, done) => {
  const settled = (body: { season: number; round: number | null }) =>
    body.season < now().getUTCFullYear() && body.round !== null;

  app.get(
    "/standings/:season/drivers",
    {
      schema: {
        tags: ["standings"],
        summary: "Drivers' championship with per-round history",
        params: SeasonParams,
        response: { 200: DriverStandingsDto, ...badRequest },
      },
    },
    async (req, reply) => {
      const body = await loadDriverStandings(db, req.params.season);
      cacheFor(reply, settled(body));
      return body;
    },
  );

  app.get(
    "/standings/:season/constructors",
    {
      schema: {
        tags: ["standings"],
        summary: "Constructors' championship with per-round history",
        params: SeasonParams,
        response: { 200: ConstructorStandingsDto, ...badRequest },
      },
    },
    async (req, reply) => {
      const body = await loadConstructorStandings(db, req.params.season);
      cacheFor(reply, settled(body));
      return body;
    },
  );
  app.get(
    "/standings/:season/races",
    {
      schema: {
        tags: ["standings"],
        summary: "Every driver's result in every race of a season",
        params: SeasonParams,
        response: { 200: SeasonRacesDto, ...badRequest },
      },
    },
    async (req, reply) => {
      const { season } = req.params;
      const rows = await db
        .select({ meeting: meetings, result: results })
        .from(results)
        .innerJoin(sessions, eq(sessions.sessionKey, results.sessionKey))
        .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
        .where(and(eq(meetings.season, season), eq(sessions.kind, "race")))
        .orderBy(asc(sessions.startsAt), asc(results.position));
      const races = [...Map.groupBy(rows, (r) => r.result.sessionKey)].map(
        ([sessionKey, group]): SeasonRaces["races"][number] => ({
          sessionKey,
          meeting: toMeetingSummary(group[0]!.meeting),
          results: group.map(({ result: r }) => ({
            driverId: r.driverId,
            position: r.position,
            status: r.status,
            points: r.points,
          })),
        }),
      );
      cacheFor(reply, season < now().getUTCFullYear() && races.length > 0);
      return { season, races };
    },
  );

  done();
};
