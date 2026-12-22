import {
  bigint,
  bigserial,
  integer,
  jsonb,
  pgEnum,
  pgSequence,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sessions } from "./calendar.js";

// "incomplete": the job ran without error but upstream has not published the core data yet.
export const runStatus = pgEnum("run_status", [
  "running",
  "succeeded",
  "failed",
  "deferred",
  "incomplete",
]);

export const ingestionRuns = pgTable("ingestion_runs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  job: text("job").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  status: runStatus("status").notNull().default("running"),
  rowsWritten: integer("rows_written").notNull().default(0),
  error: text("error"),
  params: jsonb("params"),
}).enableRLS();

export const unresolvedEntries = pgTable("unresolved_entries", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sessionKey: integer("session_key")
    .notNull()
    .references(() => sessions.sessionKey, { onDelete: "cascade" }),
  driverNumber: integer("driver_number").notNull(),
  raw: jsonb("raw").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}).enableRLS();

/** Numbers live batches, so a sequence never restarts with the worker. */
export const liveSeq = pgSequence("live_seq");

/** Live batches too large for a NOTIFY payload (8 KB). Kept for a few minutes. */
export const liveBatches = pgTable("live_batches", {
  seq: bigint("seq", { mode: "number" }).primaryKey(),
  batch: jsonb("batch").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}).enableRLS();
