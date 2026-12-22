import { asc, eq } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import type { ConstructorStandings, DriverStandings } from "@slipstream/shared";
import { teamsBySeason, toDriverRef, toTeamRef } from "./refs.js";

const { constructorStandings, driverStandings, drivers, meetings, teams } = schema;

interface RoundRow {
  round: number;
  position: number;
  points: number;
  wins: number;
}

/** The latest round's table, each line with its per-round history. Expects rows by round. */
function latestTable<R extends { standing: RoundRow }>(rows: R[], idOf: (row: R) => string) {
  const round = rows.at(-1)?.standing.round ?? null;
  const byEntity = Map.groupBy(rows, idOf);
  const lines = rows
    .filter((r) => r.standing.round === round)
    .sort((a, b) => a.standing.position - b.standing.position)
    .map((row) => ({
      row,
      standing: {
        position: row.standing.position,
        points: row.standing.points,
        wins: row.standing.wins,
        history: (byEntity.get(idOf(row)) ?? []).map(({ standing: s }) => ({
          round: s.round,
          position: s.position,
          points: s.points,
        })),
      },
    }));
  return { round, lines };
}

export async function loadDriverStandings(db: Db, season: number): Promise<DriverStandings> {
  const [rows, teamOf] = await Promise.all([
    db
      .select({ standing: driverStandings, driver: drivers })
      .from(driverStandings)
      .innerJoin(drivers, eq(drivers.id, driverStandings.driverId))
      .where(eq(driverStandings.season, season))
      .orderBy(asc(driverStandings.round)),
    teamsBySeason(db, eq(meetings.season, season)),
  ]);
  const { round, lines } = latestTable(rows, (r) => r.driver.id);
  return {
    season,
    round,
    standings: lines.map(({ row, standing }) => ({
      ...standing,
      driver: toDriverRef(row.driver),
      team: teamOf.get(`${season}:${row.driver.id}`) ?? null,
    })),
  };
}

export async function loadConstructorStandings(
  db: Db,
  season: number,
): Promise<ConstructorStandings> {
  const rows = await db
    .select({ standing: constructorStandings, team: teams })
    .from(constructorStandings)
    .innerJoin(teams, eq(teams.id, constructorStandings.teamId))
    .where(eq(constructorStandings.season, season))
    .orderBy(asc(constructorStandings.round));
  const { round, lines } = latestTable(rows, (r) => r.team.id);
  return {
    season,
    round,
    standings: lines.map(({ row, standing }) => ({ ...standing, team: toTeamRef(row.team) })),
  };
}
