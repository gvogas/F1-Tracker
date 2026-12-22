import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { schema, type Db } from "@slipstream/db";
import { DriverProfileDto, DriverSeasonDto, FIRST_SEASON } from "@slipstream/shared";
import { seasonRounds, seasonStats, teammates, totals, type ResultRow } from "../driverStats.js";
import {
  DriverParams,
  NotFoundError,
  SeasonParams,
  cacheFor,
  notFound,
  type RouteDeps,
} from "../http.js";
import { teamsBySeason, toDriverRef, toMeetingSummary, toTeamRef } from "../refs.js";

const { driverStandings, drivers, meetings, results, sessionEntries, sessions, teams } = schema;

const KINDS = ["race", "sprint", "qualifying"] as const;

/** Race, sprint and qualifying results matching `where`, in calendar order. */
async function loadResultRows(db: Db, where: SQL): Promise<ResultRow[]> {
  const rows = await db
    .select({ result: results, session: sessions, meeting: meetings, driver: drivers, team: teams })
    .from(results)
    .innerJoin(sessions, eq(sessions.sessionKey, results.sessionKey))
    .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
    .innerJoin(drivers, eq(drivers.id, results.driverId))
    .leftJoin(
      sessionEntries,
      and(
        eq(sessionEntries.sessionKey, results.sessionKey),
        eq(sessionEntries.driverId, results.driverId),
      ),
    )
    .leftJoin(teams, eq(teams.id, sessionEntries.teamId))
    .where(and(inArray(sessions.kind, [...KINDS]), where))
    .orderBy(asc(sessions.startsAt));
  return rows.map((r) => ({
    sessionKey: r.session.sessionKey,
    kind: r.session.kind as ResultRow["kind"],
    meeting: toMeetingSummary(r.meeting),
    driver: toDriverRef(r.driver),
    team: r.team && toTeamRef(r.team),
    position: r.result.position,
    grid: r.result.grid,
    points: r.result.points,
    status: r.result.status,
  }));
}

export const driverRoutes: FastifyPluginCallbackZod<RouteDeps> = (app, { db, now }, done) => {
  async function findDriver(driverId: string) {
    const [driver] = await db.select().from(drivers).where(eq(drivers.id, driverId));
    if (!driver) throw new NotFoundError(`No driver ${driverId}`);
    return driver;
  }

  /** The driver's championship line after the latest round of each season, newest first. */
  const championships = (driverId: string) =>
    db
      .selectDistinctOn([driverStandings.season])
      .from(driverStandings)
      .where(eq(driverStandings.driverId, driverId))
      .orderBy(desc(driverStandings.season), desc(driverStandings.round));

  const toChampionship = (s: typeof driverStandings.$inferSelect | undefined) =>
    s ? { position: s.position, points: s.points, wins: s.wins } : null;

  app.get(
    "/drivers/:driverId",
    {
      schema: {
        tags: ["drivers"],
        summary: `Driver profile with totals since ${FIRST_SEASON}`,
        params: DriverParams,
        response: { 200: DriverProfileDto, ...notFound },
      },
    },
    async (req, reply) => {
      const driver = await findDriver(req.params.driverId);
      const [rows, standings, teamOf] = await Promise.all([
        loadResultRows(db, eq(results.driverId, driver.id)),
        championships(driver.id),
        teamsBySeason(db, eq(sessionEntries.driverId, driver.id)),
      ]);
      const seasons = [
        ...new Set([
          ...standings.map((s) => s.season),
          ...[...teamOf.keys()].map((key) => Number.parseInt(key, 10)),
        ]),
      ]
        .sort((a, b) => b - a)
        .map((season) => ({
          season,
          team: teamOf.get(`${season}:${driver.id}`) ?? null,
          championship: toChampionship(standings.find((s) => s.season === season)),
        }));
      cacheFor(reply, false);
      return {
        driver: { ...toDriverRef(driver), nationality: driver.nationality },
        team: seasons[0]?.team ?? null,
        since: FIRST_SEASON,
        totals: totals(rows),
        seasons,
      };
    },
  );

  app.get(
    "/drivers/:driverId/seasons/:season",
    {
      schema: {
        tags: ["drivers"],
        summary: "A driver's season: results, statistics and teammate head-to-head",
        params: DriverParams.extend(SeasonParams.shape),
        response: { 200: DriverSeasonDto, ...notFound },
      },
    },
    async (req, reply) => {
      const { season } = req.params;
      const driver = await findDriver(req.params.driverId);
      const [rows, standings, teamOf] = await Promise.all([
        loadResultRows(db, eq(meetings.season, season)),
        championships(driver.id),
        teamsBySeason(
          db,
          and(eq(meetings.season, season), eq(sessionEntries.driverId, driver.id))!,
        ),
      ]);
      const own = rows.filter((r) => r.driver.id === driver.id);
      cacheFor(reply, season < now().getUTCFullYear() && own.length > 0);
      return {
        season,
        driver: toDriverRef(driver),
        team: teamOf.get(`${season}:${driver.id}`) ?? null,
        championship: toChampionship(standings.find((s) => s.season === season)),
        stats: seasonStats(own),
        rounds: seasonRounds(own),
        teammates: teammates(rows, driver.id),
      };
    },
  );
  done();
};
