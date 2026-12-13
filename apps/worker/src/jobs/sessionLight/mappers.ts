import type { z } from "zod";
import type {
  JolpicaResults,
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Pit,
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

/** Non-numeric gaps (e.g. "+1 LAP") and nulls become null. */
const gapMs = (v: number | string | null): number | null => (typeof v === "number" ? ms(v) : null);

export const mapSamples = (
  rows: Out<typeof OpenF1Interval>,
  driverIdOf: DriverIdOf,
  sessionKey: number,
) =>
  withDriver(rows, driverIdOf, (i, driverId) => ({
    sessionKey,
    at: new Date(i.date),
    driverId,
    position: null,
    gapToLeaderMs: gapMs(i.gap_to_leader),
    intervalMs: gapMs(i.interval),
  }));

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
