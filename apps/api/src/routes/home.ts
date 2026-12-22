import { and, asc, desc, eq, exists, gt, gte, isNotNull, lte, type SQL } from "drizzle-orm";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { schema } from "@slipstream/db";
import { HomeDto, type Home, type Result } from "@slipstream/shared";
import { cacheFor, type RouteDeps } from "../http.js";
import { toCircuit, toForecastHour, toMeetingSummary, toSessionSummary } from "../refs.js";
import { loadResults } from "../results.js";
import { loadConstructorStandings, loadDriverStandings } from "../standings.js";

const { circuits, driverStandings, meetings, results, sessions, weatherForecasts } = schema;

const LEADERS = 5;
const BATTLES = 4;

type Battles = NonNullable<Home["latestRace"]>["battles"];

/** The closest finishes between consecutive lead-lap cars, tightest first. */
export function closestFinishes(classification: Result[]): Battles {
  return classification
    .slice(1)
    .flatMap((behind, i): Battles => {
      const ahead = classification[i]!;
      if (ahead.position === null || ahead.gapMs === null || behind.gapMs === null) return [];
      return [{ position: ahead.position, ahead, behind, gapMs: behind.gapMs - ahead.gapMs }];
    })
    .sort((a, b) => a.gapMs - b.gapMs)
    .slice(0, BATTLES);
}

export const homeRoutes: FastifyPluginCallbackZod<RouteDeps> = (app, { db, now }, done) => {
  /** First session matching `where`. Skips testing and cancelled meetings, which have no round. */
  async function findSession(where: SQL | undefined, order: SQL) {
    const [row] = await db
      .select({ session: sessions, meeting: meetings, circuit: circuits })
      .from(sessions)
      .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
      .leftJoin(circuits, eq(circuits.id, meetings.circuitId))
      .where(and(isNotNull(meetings.round), where))
      .orderBy(order)
      .limit(1);
    return row
      ? {
          ...toSessionSummary(row.session),
          meeting: toMeetingSummary(row.meeting),
          circuit: toCircuit(row.circuit),
        }
      : null;
  }

  async function findNext(at: Date): Promise<Home["next"]> {
    const session = await findSession(gt(sessions.startsAt, at), asc(sessions.startsAt));
    if (!session) return null;
    const forecast = await db
      .select()
      .from(weatherForecasts)
      .where(eq(weatherForecasts.meetingKey, session.meeting.meetingKey))
      .orderBy(asc(weatherForecasts.at));
    return { ...session, forecast: forecast.map(toForecastHour) };
  }

  async function findLatestRace(at: Date): Promise<Home["latestRace"]> {
    const session = await findSession(
      and(
        eq(sessions.kind, "race"),
        lte(sessions.endsAt, at),
        exists(db.select().from(results).where(eq(results.sessionKey, sessions.sessionKey))),
      ),
      desc(sessions.startsAt),
    );
    if (!session) return null;
    const classification = await loadResults(db, session.sessionKey);
    return {
      session,
      podium: classification.slice(0, 3),
      battles: closestFinishes(classification),
    };
  }

  async function findLeaders(): Promise<Home["leaders"]> {
    const [latest] = await db
      .select({ season: driverStandings.season })
      .from(driverStandings)
      .orderBy(desc(driverStandings.season))
      .limit(1);
    if (!latest) return null;
    const [byDriver, byTeam] = await Promise.all([
      loadDriverStandings(db, latest.season),
      loadConstructorStandings(db, latest.season),
    ]);
    if (byDriver.round === null) return null;
    return {
      season: latest.season,
      round: byDriver.round,
      drivers: byDriver.standings.slice(0, LEADERS),
      constructors: byTeam.standings.slice(0, LEADERS),
    };
  }

  app.get(
    "/home",
    {
      schema: {
        tags: ["home"],
        summary: "Live and next session, championship leaders and the latest race",
        response: { 200: HomeDto },
      },
    },
    async (_req, reply) => {
      const at = now();
      const [live, next, leaders, latestRace] = await Promise.all([
        findSession(
          and(lte(sessions.startsAt, at), gte(sessions.endsAt, at)),
          desc(sessions.startsAt),
        ),
        findNext(at),
        findLeaders(),
        findLatestRace(at),
      ]);
      cacheFor(reply, false);
      return { live, next, leaders, latestRace };
    },
  );
  done();
};
