import { and, asc, eq } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import type { Result } from "@slipstream/shared";
import { toDriverRef, toTeamRef } from "./refs.js";

const { drivers, results, sessionEntries, teams } = schema;

/** Classification of one session, best first. */
export async function loadResults(db: Db, sessionKey: number): Promise<Result[]> {
  const rows = await db
    .select({ result: results, driver: drivers, team: teams })
    .from(results)
    .innerJoin(drivers, eq(drivers.id, results.driverId))
    .leftJoin(
      sessionEntries,
      and(
        eq(sessionEntries.sessionKey, results.sessionKey),
        eq(sessionEntries.driverId, results.driverId),
      ),
    )
    .leftJoin(teams, eq(teams.id, sessionEntries.teamId))
    .where(eq(results.sessionKey, sessionKey))
    .orderBy(asc(results.position), asc(results.driverId));

  const winner = rows.find((r) => r.result.position === 1)?.result;
  return rows.map(({ result: r, driver, team }) => ({
    position: r.position,
    driver: toDriverRef(driver),
    team: team && toTeamRef(team),
    grid: r.grid,
    status: r.status,
    points: r.points,
    timeMs: r.timeMs,
    // A lapped car's time covers fewer laps, so only lead-lap finishers can be compared.
    gapMs:
      r.status === "Finished" && r.timeMs !== null && winner?.timeMs != null
        ? r.timeMs - winner.timeMs
        : null,
    q1Ms: r.q1Ms,
    q2Ms: r.q2Ms,
    q3Ms: r.q3Ms,
  }));
}
