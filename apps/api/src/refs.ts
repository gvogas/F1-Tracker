import { desc, eq, sql, type SQL } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import type {
  Circuit,
  DriverRef,
  ForecastHour,
  MeetingSummary,
  SessionSummary,
  TeamRef,
} from "@slipstream/shared";

const { meetings, sessionEntries, sessions, teams } = schema;

export const toDriverRef = (d: typeof schema.drivers.$inferSelect): DriverRef => ({
  id: d.id,
  code: d.code,
  firstName: d.firstName,
  lastName: d.lastName,
  headshotUrl: d.headshotUrl,
});

export const toTeamRef = (t: typeof teams.$inferSelect): TeamRef => ({
  id: t.id,
  name: t.name,
  colour: t.colour,
});

export const toSessionSummary = (s: typeof sessions.$inferSelect): SessionSummary => ({
  sessionKey: s.sessionKey,
  kind: s.kind,
  name: s.name,
  startsAt: s.startsAt.toISOString(),
  endsAt: s.endsAt.toISOString(),
});

export const toMeetingSummary = (m: typeof meetings.$inferSelect): MeetingSummary => ({
  meetingKey: m.meetingKey,
  season: m.season,
  round: m.round,
  name: m.name,
});

export const toCircuit = (c: typeof schema.circuits.$inferSelect | null): Circuit | null =>
  c && {
    id: c.id,
    name: c.name,
    locality: c.locality,
    country: c.country,
    // jsonb written by projectOutline; the response schema checks the shape.
    outline: c.outline as Circuit["outline"],
  };

export const toForecastHour = (f: typeof schema.weatherForecasts.$inferSelect): ForecastHour => ({
  at: f.at.toISOString(),
  tempC: f.tempC,
  rainProb: f.rainProb,
  windKmh: f.windKmh,
});

/**
 * Each driver's team per season, keyed `${season}:${driverId}`. The last race decides;
 * drivers who only took part in practice fall back to their last session.
 */
export async function teamsBySeason(db: Db, where: SQL): Promise<Map<string, TeamRef>> {
  const rows = await db
    .selectDistinctOn([meetings.season, sessionEntries.driverId], {
      season: meetings.season,
      driverId: sessionEntries.driverId,
      team: teams,
    })
    .from(sessionEntries)
    .innerJoin(sessions, eq(sessions.sessionKey, sessionEntries.sessionKey))
    .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
    .innerJoin(teams, eq(teams.id, sessionEntries.teamId))
    .where(where)
    .orderBy(
      meetings.season,
      sessionEntries.driverId,
      desc(sql`${sessions.kind} = 'race'`),
      desc(sessions.startsAt),
    );
  return new Map(rows.map((r) => [`${r.season}:${r.driverId}`, toTeamRef(r.team)]));
}
