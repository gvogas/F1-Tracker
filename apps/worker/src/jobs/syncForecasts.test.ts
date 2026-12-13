import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { createUpstreamClient } from "../upstream/client.js";
import { syncForecasts } from "./syncForecasts.js";

function loadFixture(source: string, name: string): unknown {
  const url = new URL(
    `../../../../packages/shared/test/fixtures/${source}/${name}.json`,
    import.meta.url,
  );
  return JSON.parse(readFileSync(url, "utf8"));
}

const { circuits, meetings, sessions, weatherForecasts, ingestionRuns } = schema;

const OM = "https://api.open-meteo.com";
const body = loadFixture("openmeteo", "forecast-bahrain") as JsonBodyType;

let seen: URL[] = [];
const server = setupServer();
const silent = { info() {}, warn() {}, error() {} };

describe("syncForecasts", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  const openmeteo = createUpstreamClient({
    name: "openmeteo",
    baseUrl: OM,
    limits: { perSecond: 1000 },
  });
  const now = () => new Date("2026-12-13T06:00:00Z");

  const route = (b: JsonBodyType = body) =>
    http.get(`${OM}/v1/forecast`, ({ request }) => {
      seen.push(new URL(request.url));
      return HttpResponse.json(b);
    });

  beforeAll(async () => {
    testDb = await startTestDb();
    server.listen({ onUnhandledRequest: "error" });
  });
  afterAll(async () => {
    server.close();
    await testDb?.stop();
  });
  beforeEach(async () => {
    seen = [];
    const db = testDb.db;
    await db.delete(weatherForecasts);
    await db.delete(sessions);
    await db.delete(meetings);
    await db.delete(circuits);
    await db.delete(ingestionRuns);
    await db.insert(circuits).values({ id: "bahrain", name: "Sakhir", lat: 26.0325, lng: 50.5106 });
    await db.insert(circuits).values({ id: "nocoords", name: "Nowhere" });
    await db.insert(meetings).values({
      meetingKey: 77,
      season: 2026,
      round: 1,
      name: "Test GP",
      circuitId: "bahrain",
      dateStart: new Date("2026-12-13T11:30:00Z"),
    });
    // Race on Tuesday 2026-12-15: window 12-13..12-15 is the fixture's 72 hours.
    await db.insert(sessions).values([
      {
        sessionKey: 701,
        meetingKey: 77,
        kind: "practice",
        name: "Practice 1",
        startsAt: new Date("2026-12-13T11:30:00Z"),
        endsAt: new Date("2026-12-13T12:30:00Z"),
      },
      {
        sessionKey: 702,
        meetingKey: 77,
        kind: "race",
        name: "Race",
        startsAt: new Date("2026-12-15T15:00:00Z"),
        endsAt: new Date("2026-12-15T17:00:00Z"),
      },
    ]);
    server.use(route());
  });
  afterEach(() => server.resetHandlers());

  const run = (key = 77) => syncForecasts({ db: testDb.db, openmeteo, now, log: silent }, key);

  it("writes 72 hourly rows and sends the expected query", async () => {
    expect(await run()).toEqual({ hours: 72 });
    const rows = await testDb.db.select().from(weatherForecasts);
    expect(rows).toHaveLength(72);
    expect(rows.every((r) => r.fetchedAt.getTime() === now().getTime())).toBe(true);
    const q = seen[0]!.searchParams;
    expect(q.get("latitude")).toBe("26.0325");
    expect(q.get("longitude")).toBe("50.5106");
    expect(q.get("start_date")).toBe("2026-12-13");
    expect(q.get("end_date")).toBe("2026-12-15");
    expect(q.get("hourly")).toBe("temperature_2m,precipitation_probability,wind_speed_10m");
    expect(q.get("timezone")).toBe("UTC");
    const first = rows.sort((a, b) => a.at.getTime() - b.at.getTime())[0]!;
    expect(first.at.toISOString()).toBe("2026-12-13T00:00:00.000Z");
  });

  it("is idempotent", async () => {
    await run();
    await run();
    expect(await testDb.db.select().from(weatherForecasts)).toHaveLength(72);
  });

  it("treats empty hourly arrays as a no-op", async () => {
    await run();
    server.use(
      route({
        latitude: 1,
        longitude: 1,
        hourly: {
          time: [],
          temperature_2m: [],
          precipitation_probability: [],
          wind_speed_10m: [],
        },
      }),
    );
    expect(await run()).toEqual({ hours: 0 });
    expect(await testDb.db.select().from(weatherForecasts)).toHaveLength(72);
  });

  it("throws naming the meeting when it has no circuit", async () => {
    await testDb.db.update(meetings).set({ circuitId: null }).where(eq(meetings.meetingKey, 77));
    await expect(run()).rejects.toThrow(/77/);
    expect(seen).toHaveLength(0);
  });

  it("throws naming the meeting when the circuit has no lat/lng", async () => {
    await testDb.db
      .update(meetings)
      .set({ circuitId: "nocoords" })
      .where(eq(meetings.meetingKey, 77));
    await expect(run()).rejects.toThrow(/77/);
  });

  it("throws naming an unknown meeting", async () => {
    await expect(run(999)).rejects.toThrow(/999/);
  });

  it("records the run with the meeting key", async () => {
    await run();
    const [r] = await testDb.db.select().from(ingestionRuns);
    expect(r).toMatchObject({
      job: "sync:forecasts",
      status: "succeeded",
      params: { meetingKey: 77 },
    });
  });
});
