import type { z } from "zod";
import { parseLapTime } from "@slipstream/shared";
import type {
  JolpicaQualifying,
  JolpicaResults,
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Pit,
  OpenF1Position,
  OpenF1RaceControl,
  OpenF1Stint,
  OpenF1Weather,
} from "@slipstream/shared";

type Out<T extends z.ZodType> = z.output<T>;
export type DriverIdOf = (driverNumber: number) => string | undefined;
type Mapped<T> = { rows: T[]; skipped: number };

const ms = (seconds: number | null | undefined): number | null =>
  typeof seconds === "number" ? Math.round(seconds * 1000) : null;
const date = (iso: string | null): Date | null => (iso === null ? null : new Date(iso));

/** Maps rows keyed by driver number, dropping (and counting) unresolved drivers. */
function withDriver<R extends { driver_number: number }, T>(
  rows: R[],
  driverIdOf: DriverIdOf,
  map: (row: R, driverId: string) => T | null,
): Mapped<T> {
  const out: T[] = [];
  let skipped = 0;
  for (const row of rows) {
    const id = driverIdOf(row.driver_number);
    const mapped = id === undefined ? null : map(row, id);
    if (mapped === null) skipped++;
    else out.push(mapped);
  }
  return { rows: out, skipped };
}

export const mapLaps = (rows: Out<typeof OpenF1Lap>, driverIdOf: DriverIdOf, sessionKey: number) =>
  withDriver(rows, driverIdOf, (l, driverId) => ({
    sessionKey,
    driverId,
    lapNumber: l.lap_number,
    lapMs: ms(l.lap_duration),
    s1Ms: ms(l.duration_sector_1),
    s2Ms: ms(l.duration_sector_2),
    s3Ms: ms(l.duration_sector_3),
    pitOut: l.is_pit_out_lap,
    startedAt: date(l.date_start),
  }));

export const mapStints = (
  rows: Out<typeof OpenF1Stint>,
  driverIdOf: DriverIdOf,
  sessionKey: number,
) =>
  withDriver(rows, driverIdOf, (s, driverId) => ({
    sessionKey,
    driverId,
    stintNumber: s.stint_number,
    compound: s.compound,
    lapStart: s.lap_start,
    lapEnd: s.lap_end,
    tyreAgeAtStart: s.tyre_age_at_start,
  }));

/** Pit rows without a lap number cannot be keyed and are skipped. */
export const mapPits = (rows: Out<typeof OpenF1Pit>, driverIdOf: DriverIdOf, sessionKey: number) =>
  withDriver(rows, driverIdOf, (p, driverId) =>
    p.lap_number === null
      ? null
      : {
          sessionKey,
          driverId,
          lapNumber: p.lap_number,
          durationMs: ms(p.pit_duration ?? p.lane_duration),
          at: new Date(p.date),
        },
  );

type Gap = { ms: number | null; laps: number | null };

/** OpenF1 gaps are seconds, or "+1 LAP" / "+2 LAPS" for lapped cars; anything else is unknown. */
function parseGap(v: number | string | null): Gap {
  if (typeof v === "number") return { ms: ms(v), laps: null };
  const lapped = v === null ? null : /^\+?(\d+)\s*LAPS?$/i.exec(v.trim());
  return { ms: null, laps: lapped ? Number(lapped[1]) : null };
}

interface SampleState {
  position: number | null;
  gapToLeaderMs: number | null;
  gapToLeaderLaps: number | null;
  intervalMs: number | null;
  intervalLaps: number | null;
}

/**
 * Merges OpenF1's position and interval streams into one row per driver and instant. Each
 * row carries the last known value of the stream that did not change, so it is a complete
 * state. Rows come out ordered by time.
 */
export function mapSamples(
  intervals: Out<typeof OpenF1Interval>,
  positions: Out<typeof OpenF1Position>,
  driverIdOf: DriverIdOf,
  sessionKey: number,
) {
  type Update = { at: number; driverId: string; patch: Partial<SampleState> };
  const fromIntervals = withDriver(intervals, driverIdOf, (i, driverId): Update => {
    const gap = parseGap(i.gap_to_leader);
    const interval = parseGap(i.interval);
    return {
      at: Date.parse(i.date),
      driverId,
      patch: {
        gapToLeaderMs: gap.ms,
        gapToLeaderLaps: gap.laps,
        intervalMs: interval.ms,
        intervalLaps: interval.laps,
      },
    };
  });
  const fromPositions = withDriver(positions, driverIdOf, (p, driverId): Update | null =>
    p.position === null
      ? null
      : { at: Date.parse(p.date), driverId, patch: { position: p.position } },
  );
  const updates = [...fromPositions.rows, ...fromIntervals.rows].sort((a, b) => a.at - b.at);

  type Row = SampleState & { sessionKey: number; at: Date; driverId: string };
  const rows: Row[] = [];
  const latest = new Map<string, Row>();
  for (const { at, driverId, patch } of updates) {
    const prev = latest.get(driverId);
    if (prev?.at.getTime() === at) {
      Object.assign(prev, patch);
      continue;
    }
    const row: Row = {
      position: prev?.position ?? null,
      gapToLeaderMs: prev?.gapToLeaderMs ?? null,
      gapToLeaderLaps: prev?.gapToLeaderLaps ?? null,
      intervalMs: prev?.intervalMs ?? null,
      intervalLaps: prev?.intervalLaps ?? null,
      ...patch,
      sessionKey,
      at: new Date(at),
      driverId,
    };
    latest.set(driverId, row);
    rows.push(row);
  }
  return { rows, skipped: fromIntervals.skipped + fromPositions.skipped };
}

export const mapRaceControl = (rows: Out<typeof OpenF1RaceControl>, sessionKey: number) =>
  rows.map((r) => ({
    sessionKey,
    at: new Date(r.date),
    lapNumber: r.lap_number,
    category: r.category,
    flag: r.flag,
    scope: r.scope,
    message: r.message,
  }));

export const mapWeather = (rows: Out<typeof OpenF1Weather>, sessionKey: number) =>
  rows.map((w) => ({
    sessionKey,
    at: new Date(w.date),
    airC: w.air_temperature,
    trackC: w.track_temperature,
    humidity: w.humidity,
    windMs: w.wind_speed,
    windDir: w.wind_direction,
    rainfall: w.rainfall === null ? null : w.rainfall > 0,
  }));

export function mapResults(races: Out<typeof JolpicaResults>, sessionKey: number) {
  const rows = races.flatMap((race) => race.Results);
  return rows.map((r) => {
    const millis = r.Time?.millis;
    return {
      sessionKey,
      driverId: r.Driver.driverId,
      position: Number(r.position),
      grid: Number(r.grid),
      status: r.status,
      points: Number(r.points),
      timeMs: millis === undefined ? null : Number(millis),
      gapMs: null,
    };
  });
}

/** `timeMs` is the time from the last segment the driver set one in. */
export function mapQualifying(races: Out<typeof JolpicaQualifying>, sessionKey: number) {
  const lap = (text: string | undefined) => (text === undefined ? null : parseLapTime(text));
  return races
    .flatMap((race) => race.QualifyingResults)
    .map((r) => {
      const [q1Ms, q2Ms, q3Ms] = [lap(r.Q1), lap(r.Q2), lap(r.Q3)];
      return {
        sessionKey,
        driverId: r.Driver.driverId,
        position: r.position === undefined ? null : Number(r.position),
        timeMs: q3Ms ?? q2Ms ?? q1Ms,
        q1Ms,
        q2Ms,
        q3Ms,
      };
    });
}

/** Headshot URL keyed by resolved driver id, from OpenF1 driver rows. */
export function headshots(
  drivers: Out<typeof OpenF1Driver>,
  driverIdOf: DriverIdOf,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of drivers) {
    const id = driverIdOf(d.driver_number);
    if (id !== undefined && d.headshot_url) out.set(id, d.headshot_url);
  }
  return out;
}

/** Team colour ('#rrggbb') keyed by resolved team id, from OpenF1 driver rows. */
export function teamColours(
  drivers: Out<typeof OpenF1Driver>,
  teamIdOf: (driverNumber: number) => string | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of drivers) {
    const id = teamIdOf(d.driver_number);
    if (id !== undefined && d.team_colour && !out.has(id)) out.set(id, `#${d.team_colour}`);
  }
  return out;
}
