import {
  didStart,
  isClassified,
  isDnf,
  type DriverRef,
  type DriverSeason,
  type MeetingSummary,
  type TeamRef,
} from "@slipstream/shared";

/** One driver's result in one race, sprint or qualifying session. */
export interface ResultRow {
  sessionKey: number;
  kind: "race" | "sprint" | "qualifying";
  meeting: MeetingSummary;
  driver: DriverRef;
  team: TeamRef | null;
  position: number | null;
  grid: number | null;
  points: number | null;
  status: string | null;
}

type Totals = Omit<DriverSeason["stats"], "avgFinish" | "avgGrid">;

/** Totals over one driver's rows. */
export function totals(rows: ResultRow[]): Totals {
  const races = rows.filter((r) => r.kind === "race");
  const top = (n: number) =>
    races.filter((r) => r.position !== null && r.position <= n && isClassified(r.status)).length;
  return {
    races: races.filter((r) => didStart(r.status)).length,
    wins: top(1),
    podiums: top(3),
    poles: rows.filter((r) => r.kind === "qualifying" && r.position === 1).length,
    points: rows.reduce((sum, r) => sum + (r.points ?? 0), 0),
    dnfs: races.filter((r) => isDnf(r.status)).length,
  };
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
}

export function seasonStats(rows: ResultRow[]): DriverSeason["stats"] {
  const races = rows.filter((r) => r.kind === "race");
  return {
    ...totals(rows),
    avgFinish: average(
      races.flatMap((r) => (r.position !== null && isClassified(r.status) ? [r.position] : [])),
    ),
    // Jolpica records a pit-lane start as grid 0.
    avgGrid: average(races.flatMap((r) => (r.grid !== null && r.grid > 0 ? [r.grid] : []))),
  };
}

/** One entry per meeting, in the order the rows come in. */
export function seasonRounds(rows: ResultRow[]): DriverSeason["rounds"] {
  return [...Map.groupBy(rows, (r) => r.meeting.meetingKey).values()].map((group) => {
    const of = (kind: ResultRow["kind"]) => group.find((r) => r.kind === kind);
    const [qualifying, sprint, race] = [of("qualifying"), of("sprint"), of("race")];
    return {
      meeting: group[0]!.meeting,
      qualifying: qualifying
        ? { sessionKey: qualifying.sessionKey, position: qualifying.position }
        : null,
      sprint: sprint
        ? {
            sessionKey: sprint.sessionKey,
            position: sprint.position,
            points: sprint.points,
            status: sprint.status,
          }
        : null,
      race: race
        ? {
            sessionKey: race.sessionKey,
            grid: race.grid,
            position: race.position,
            points: race.points,
            status: race.status,
          }
        : null,
    };
  });
}

/**
 * Qualifying and race record against everyone who shared a team with the driver in the same
 * session, most sessions together first. `season` holds every driver's rows.
 */
export function teammates(season: ResultRow[], driverId: string): DriverSeason["teammates"] {
  const bySession = Map.groupBy(season, (r) => r.sessionKey);
  const records = new Map<string, DriverSeason["teammates"][number]>();
  for (const own of season) {
    if (own.driver.id !== driverId || own.team === null || own.kind === "sprint") continue;
    for (const mate of bySession.get(own.sessionKey) ?? []) {
      if (mate.driver.id === driverId || mate.team?.id !== own.team.id) continue;
      const record = records.get(mate.driver.id) ?? {
        driver: mate.driver,
        qualifying: { won: 0, lost: 0 },
        race: { won: 0, lost: 0 },
      };
      records.set(mate.driver.id, record);
      if (own.position === null || mate.position === null) continue;
      if (own.kind === "race" && !(isClassified(own.status) && isClassified(mate.status))) continue;
      record[own.kind === "race" ? "race" : "qualifying"][
        own.position < mate.position ? "won" : "lost"
      ]++;
    }
  }
  const met = (r: DriverSeason["teammates"][number]) =>
    r.qualifying.won + r.qualifying.lost + r.race.won + r.race.lost;
  return [...records.values()].sort((a, b) => met(b) - met(a));
}
