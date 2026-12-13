import {
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { circuits, drivers, teams } from "./reference.js";

export const sessionKind = pgEnum("session_kind", [
  "practice",
  "qualifying",
  "sprint_qualifying",
  "sprint",
  "race",
]);

export const telemetryStatus = pgEnum("telemetry_status", [
  "none",
  "queued",
  "hydrating",
  "ready",
  "failed",
  "evicted",
]);

export const meetings = pgTable("meetings", {
  meetingKey: integer("meeting_key").primaryKey(),
  season: integer("season").notNull(),
  round: integer("round"),
  name: text("name").notNull(),
  circuitId: text("circuit_id").references(() => circuits.id),
  dateStart: timestamp("date_start", { withTimezone: true, mode: "date" }).notNull(),
}).enableRLS();

export const weatherForecasts = pgTable(
  "weather_forecasts",
  {
    meetingKey: integer("meeting_key")
      .notNull()
      .references(() => meetings.meetingKey),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
    tempC: real("temp_c"),
    rainProb: real("rain_prob"),
    windKmh: real("wind_kmh"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.meetingKey, t.at] })],
).enableRLS();

export const sessions = pgTable(
  "sessions",
  {
    sessionKey: integer("session_key").primaryKey(),
    meetingKey: integer("meeting_key")
      .notNull()
      .references(() => meetings.meetingKey),
    kind: sessionKind("kind").notNull(),
    name: text("name").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }).notNull(),
    telemetryStatus: telemetryStatus("telemetry_status").notNull().default("none"),
    telemetryBytes: integer("telemetry_bytes").notNull().default(0),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("sessions_starts_at_idx").on(t.startsAt),
    index("sessions_meeting_key_idx").on(t.meetingKey),
  ],
).enableRLS();

export const sessionEntries = pgTable(
  "session_entries",
  {
    sessionKey: integer("session_key")
      .notNull()
      .references(() => sessions.sessionKey, { onDelete: "cascade" }),
    driverNumber: integer("driver_number").notNull(),
    driverId: text("driver_id")
      .notNull()
      .references(() => drivers.id),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id),
  },
  (t) => [primaryKey({ columns: [t.sessionKey, t.driverNumber] })],
).enableRLS();
