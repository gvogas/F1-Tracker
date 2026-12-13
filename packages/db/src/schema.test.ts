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

it("has row level security enabled on every public table", async () => {
  const rows = await t.sql`
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`;
  expect([...rows]).toEqual([]);
});

it("rejects an unknown session kind", async () => {
  await t.db
    .insert(meetings)
    .values({ meetingKey: 2, season: 2024, round: 1, name: "Kind test", dateStart: new Date() });
  const err: unknown = await t.db
    .insert(sessions)
    .values({
      sessionKey: 2,
      meetingKey: 2,
      kind: "sprint_shootout" as "race",
      name: "x",
      startsAt: new Date(),
      endsAt: new Date(),
    })
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  expect(err).toBeInstanceOf(Error);
  expect(((err as Error).cause as Error).message).toMatch(
    /session_kind|invalid input value for enum/,
  );
});
