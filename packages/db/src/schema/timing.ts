import {
  bigserial,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sessions } from "./calendar.js";
import { drivers, teams } from "./reference.js";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const sessionFk = () =>
  integer("session_key")
    .notNull()
    .references(() => sessions.sessionKey, { onDelete: "cascade" });
const driverFk = () =>
  text("driver_id")
    .notNull()
    .references(() => drivers.id);

export const laps = pgTable(
  "laps",
  {
    sessionKey: sessionFk(),
    driverId: driverFk(),
    lapNumber: integer("lap_number").notNull(),
    lapMs: integer("lap_ms"),
    s1Ms: integer("s1_ms"),
    s2Ms: integer("s2_ms"),
    s3Ms: integer("s3_ms"),
    pitOut: boolean("pit_out").notNull().default(false),
    startedAt: tstz("started_at"),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverId, t.lapNumber] })],
).enableRLS();

export const stints = pgTable(
  "stints",
  {
    sessionKey: sessionFk(),
    driverId: driverFk(),
    stintNumber: integer("stint_number").notNull(),
    compound: text("compound"),
    lapStart: integer("lap_start"),
    lapEnd: integer("lap_end"),
    tyreAgeAtStart: integer("tyre_age_at_start"),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverId, t.stintNumber] })],
).enableRLS();

export const pitStops = pgTable(
  "pit_stops",
  {
    sessionKey: sessionFk(),
    driverId: driverFk(),
    lapNumber: integer("lap_number").notNull(),
    durationMs: integer("duration_ms"),
    at: tstz("at"),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverId, t.lapNumber] })],
).enableRLS();

/**
 * Each row is a driver's full tower state at `at` (OpenF1 positions and intervals merged),
 * so the latest row per driver at or before t is the tower at t. For a lapped car the
 * *_ms gap is null and the matching *_laps column holds the laps down.
 */
export const timingSamples = pgTable(
  "timing_samples",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sessionKey: sessionFk(),
    at: tstz("at").notNull(),
    driverId: driverFk(),
    position: integer("position"),
    gapToLeaderMs: integer("gap_to_leader_ms"),
    gapToLeaderLaps: integer("gap_to_leader_laps"),
    intervalMs: integer("interval_ms"),
    intervalLaps: integer("interval_laps"),
  },
  (t) => [index("timing_samples_session_at_idx").on(t.sessionKey, t.at)],
).enableRLS();

export const raceControl = pgTable(
  "race_control",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sessionKey: sessionFk(),
    at: tstz("at").notNull(),
    lapNumber: integer("lap_number"),
    category: text("category"),
    flag: text("flag"),
    scope: text("scope"),
    message: text("message"),
  },
  (t) => [index("race_control_session_at_idx").on(t.sessionKey, t.at)],
).enableRLS();

export const weather = pgTable(
  "weather",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sessionKey: sessionFk(),
    at: tstz("at").notNull(),
    airC: real("air_c"),
    trackC: real("track_c"),
    humidity: real("humidity"),
    windMs: real("wind_ms"),
    windDir: integer("wind_dir"),
    rainfall: boolean("rainfall"),
  },
  (t) => [index("weather_session_at_idx").on(t.sessionKey, t.at)],
).enableRLS();

export const results = pgTable(
  "results",
  {
    sessionKey: sessionFk(),
    driverId: driverFk(),
    position: integer("position"),
    grid: integer("grid"),
    status: text("status"),
    points: real("points"),
    timeMs: integer("time_ms"),
    gapMs: integer("gap_ms"),
    // Qualifying only; null for the segments a driver did not reach or set a time in.
    q1Ms: integer("q1_ms"),
    q2Ms: integer("q2_ms"),
    q3Ms: integer("q3_ms"),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverId] })],
).enableRLS();

export const driverStandings = pgTable(
  "driver_standings",
  {
    season: integer("season").notNull(),
    round: integer("round").notNull(),
    driverId: driverFk(),
    position: integer("position").notNull(),
    points: real("points").notNull(),
    wins: integer("wins").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.season, t.round, t.driverId] }),
    index("driver_standings_season_round_idx").on(t.season, t.round),
  ],
).enableRLS();

export const constructorStandings = pgTable(
  "constructor_standings",
  {
    season: integer("season").notNull(),
    round: integer("round").notNull(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id),
    position: integer("position").notNull(),
    points: real("points").notNull(),
    wins: integer("wins").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.season, t.round, t.teamId] }),
    index("constructor_standings_season_round_idx").on(t.season, t.round),
  ],
).enableRLS();
