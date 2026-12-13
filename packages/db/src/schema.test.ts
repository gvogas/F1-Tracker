import { afterAll, beforeAll, expect, it } from "vitest";
import { startTestDb, type TestDb } from "./testing.js";
import { meetings, sessions } from "./schema/index.js";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

const TABLES = [
  "circuits",
  "teams",
  "drivers",
  "weather_forecasts",
  "meetings",
  "sessions",
  "session_entries",
  "laps",
  "stints",
  "pit_stops",
  "timing_samples",
  "race_control",
  "weather",
  "results",
  "driver_standings",
  "constructor_standings",
  "location_chunks",
  "car_chunks",
  "user_favourites",
  "ingestion_runs",
  "unresolved_entries",
];

it("creates every table in the public schema", async () => {
  const rows = await t.sql`
    select table_name from information_schema.tables where table_schema = 'public'`;
  const names = rows.map((r) => r["table_name"] as string);
  for (const name of TABLES) expect(names).toContain(name);
});

it("allows a meeting with a null round", async () => {
  await t.db
    .insert(meetings)
    .values({ meetingKey: 1, season: 2024, round: null, name: "Testing", dateStart: new Date() });
  const rows = await t.sql`select round from meetings where meeting_key = 1`;
  expect(rows[0]?.["round"]).toBeNull();
});

it("rejects an unknown session kind", async () => {
  await expect(
    t.db.insert(sessions).values({
      sessionKey: 1,
      meetingKey: 1,
      kind: "sprint_shootout" as "race",
      name: "x",
      startsAt: new Date(),
      endsAt: new Date(),
    }),
  ).rejects.toThrow();
});
