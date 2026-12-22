import { eq } from "drizzle-orm";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { TrackTransformDto, applyTransform, chunkTimes, type Point } from "@slipstream/shared";
import { enqueueTelemetry } from "../schedule.js";
import { createUpstreamClient } from "../upstream/client.js";
import { evictTelemetry, hydrateTelemetry, requestTelemetry } from "./hydrateTelemetry.js";

const { carChunks, circuits, laps, locationChunks, sessionEntries, sessions } = schema;

const OF1 = "https://api.openf1.org/v1";
const HOUR = 3_600_000;
const START = Date.parse("2024-03-02T15:00:00Z");
const NOW = new Date("2024-03-10T00:00:00Z");
const [OLD, RACE, LATEST] = [1, 2, 3];
const LAP_MS = 80_000;

/** An uneven closed track, so only one rotation and start fits. */
const track = (fraction: number): Point => {
  const a = 2 * Math.PI * fraction;
  const r = 300 + 60 * Math.cos(2 * a) + 40 * Math.sin(3 * a) + 25 * Math.cos(5 * a);
  return [500 + r * Math.cos(a), 500 + r * Math.sin(a)];
};
/** Where OpenF1 would put that point: ten times larger, turned a quarter and moved. */
const upstream = ([x, y]: Point): Point => [-10 * y + 700, 10 * x - 1_300];
const placeAt = (ms: number) => track((((ms - START) / LAP_MS) % 1) + 0.25);

let testDb: Awaited<ReturnType<typeof startTestDb>>;
const server = setupServer();
const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const openf1 = createUpstreamClient({
  name: "openf1",
  baseUrl: OF1,
  limits: { perSecond: 10_000 },
  maxRetries: 0,
});
const run = (sessionKey: number, budgetMb = 100, now = NOW) =>
  hydrateTelemetry({ db: testDb.db, openf1, budgetMb, now: () => now, log: silent }, sessionKey);
const statusOf = async (key: number) =>
  (await testDb.db.select().from(sessions).where(eq(sessions.sessionKey, key)))[0]!;

/** Samples every 250 ms for the first four minutes, refusing ranges above an hour. */
function serve({ maxRangeMs = HOUR, empty = false } = {}) {
  const ranges: number[] = [];
  const handler = (path: string, row: (at: number) => object) =>
    http.get(`${OF1}/${path}`, ({ request }) => {
      const q = new URL(request.url).searchParams;
      const from = Date.parse(q.get("date>")!);
      const to = Date.parse(q.get("date<")!);
      if (to - from > maxRangeMs) return new HttpResponse("too much data", { status: 422 });
      ranges.push(to - from);
      if (empty) return new HttpResponse(null, { status: 404 });
      const rows: object[] = [];
      for (let at = START - 1_000; at < START + 4 * 60_000; at += 250) {
        if (at >= from && at <= to) {
          rows.push({
            date: new Date(at).toISOString(),
            driver_number: Number(q.get("driver_number")),
            session_key: Number(q.get("session_key")),
            meeting_key: 1,
            ...row(at),
          });
        }
      }
      return HttpResponse.json(rows);
    });
  server.use(
    handler("location", (at) => {
      if (at < START) return { x: 0, y: 0, z: 0 };
      const [x, y] = upstream(placeAt(at));
      return { x: Math.round(x), y: Math.round(y), z: 70 };
    }),
    handler("car_data", () => ({
      speed: 301,
      throttle: 100,
      brake: 0,
      n_gear: 8,
      rpm: 11_500,
      drs: 12,
    })),
  );
  return ranges;
}

beforeAll(async () => {
  testDb = await startTestDb();
  server.listen({ onUnhandledRequest: "error" });
  const { db } = testDb;
  await db.insert(schema.teams).values({ id: "red_bull", name: "Red Bull" });
  await db
    .insert(schema.drivers)
    .values({ id: "max_verstappen", code: "VER", firstName: "Max", lastName: "Verstappen" });
  await db.insert(circuits).values({
    id: "bahrain",
    name: "Bahrain",
    outline: Array.from({ length: 200 }, (_, i) => track(i / 200)),
  });
  await db.insert(schema.meetings).values({
    meetingKey: 1,
    season: 2024,
    round: 1,
    name: "Bahrain Grand Prix",
    circuitId: "bahrain",
    dateStart: new Date(START),
  });
});
beforeEach(async () => {
  const { db } = testDb;
  server.resetHandlers();
  await db.delete(sessions);
  await db.update(circuits).set({ openf1Transform: null });
  for (const [sessionKey, day] of [
    [OLD, -1],
    [RACE, 0],
    [LATEST, 1],
  ] as const) {
    const startsAt = new Date(START + day * 24 * HOUR);
    await db.insert(sessions).values({
      sessionKey,
      meetingKey: 1,
      kind: "race",
      name: "Race",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 2 * HOUR),
    });
    await db
      .insert(sessionEntries)
      .values({ sessionKey, driverNumber: 1, driverId: "max_verstappen", teamId: "red_bull" });
    await db.insert(laps).values({
      sessionKey,
      driverId: "max_verstappen",
      lapNumber: 2,
      startedAt: new Date(startsAt.getTime() + LAP_MS),
      lapMs: LAP_MS,
    });
  }
});
afterAll(async () => {
  server.close();
  await testDb?.stop();
});

describe("hydrateTelemetry", () => {
  it("stores packed chunks and splits ranges OpenF1 finds too large", async () => {
    const ranges = serve();
    const result = await run(RACE);
    expect(ranges.length).toBeGreaterThan(2);
    expect(Math.max(...ranges)).toBeLessThanOrEqual(HOUR);

    const places = await testDb.db
      .select()
      .from(locationChunks)
      .where(eq(locationChunks.sessionKey, RACE))
      .orderBy(locationChunks.t0);
    // The second before the start had no position; the four minutes after it did.
    expect(places.map((c) => c.n)).toEqual([240, 240, 240, 240]);
    expect(places[0]!.t0).toEqual(new Date(START));
    const times = chunkTimes({ t0: places[1]!.t0.getTime(), dt: places[1]!.dt });
    expect(times.at(-1)).toBe(START + 2 * 60_000 - 250);
    const cars = await testDb.db.select().from(carChunks).where(eq(carChunks.sessionKey, RACE));
    expect(cars.reduce((n, c) => n + c.n, 0)).toBe(964);
    expect(cars[0]).toMatchObject({ speed: expect.arrayContaining([301]) as number[] });

    const session = await statusOf(RACE);
    expect(session).toMatchObject({ telemetryStatus: "ready", lastAccessedAt: NOW });
    expect(session.telemetryBytes).toBeGreaterThan(1_000);
    expect(result).toEqual({ bytes: session.telemetryBytes, evicted: [] });
    expect(await run(RACE)).toEqual({ skipped: "already stored" });
  });

  it("works out where OpenF1's coordinates are on the outline", async () => {
    serve();
    await run(RACE);
    const [circuit] = await testDb.db.select().from(circuits);
    const transform = TrackTransformDto.parse(circuit!.openf1Transform);
    expect(transform.reversed).toBe(false);
    expect(transform.rms).toBeLessThan(5);
    for (const f of [0.1, 0.45, 0.8]) {
      const [x, y] = applyTransform(transform.matrix, ...upstream(track(f)));
      const [ex, ey] = track(f);
      expect(Math.hypot(x - ex, y - ey)).toBeLessThan(8);
    }
  });

  it("records a failure, and replaces partial data on the next attempt", async () => {
    serve({ empty: true });
    await expect(run(RACE)).rejects.toThrow("no positions");
    expect((await statusOf(RACE)).telemetryStatus).toBe("failed");
    server.resetHandlers();
    serve();
    await run(RACE);
    await testDb.db
      .update(sessions)
      .set({ telemetryStatus: "queued" })
      .where(eq(sessions.sessionKey, RACE));
    await run(RACE);
    const places = await testDb.db
      .select()
      .from(locationChunks)
      .where(eq(locationChunks.sessionKey, RACE));
    expect(places).toHaveLength(4);
  });

  it("waits while a session is live", async () => {
    const during = new Date(START + HOUR);
    const result = await run(OLD, 100, during);
    expect(result).toHaveProperty("deferredUntil");
    expect((await statusOf(OLD)).telemetryStatus).toBe("none");
  });
});

describe("evictTelemetry", () => {
  it("drops the least recently watched, but never the latest race or the one just stored", async () => {
    const { db } = testDb;
    const store = async (sessionKey: number, day: number) => {
      await db
        .update(sessions)
        .set({
          telemetryStatus: "ready",
          telemetryBytes: 100,
          lastAccessedAt: new Date(START + day * 24 * HOUR),
        })
        .where(eq(sessions.sessionKey, sessionKey));
      await db.insert(locationChunks).values({
        sessionKey,
        driverId: "max_verstappen",
        t0: new Date(START),
        n: 1,
        dt: [0],
        xs: [1],
        ys: [1],
      });
    };
    await store(LATEST, 1);
    await store(OLD, 2);
    await store(RACE, 3);
    expect(await evictTelemetry(db, 300, RACE)).toEqual([]);
    expect(await evictTelemetry(db, 150, RACE)).toEqual([OLD]);
    expect(await statusOf(OLD)).toMatchObject({ telemetryStatus: "evicted", telemetryBytes: 0 });
    expect(await evictTelemetry(db, 0, RACE)).toEqual([]);
    const left = await db.select({ key: locationChunks.sessionKey }).from(locationChunks);
    expect(left.map((l) => l.key).sort()).toEqual([RACE, LATEST]);
  });
});

describe("requesting telemetry", () => {
  it("queues once, and hands every waiting session to the queue", async () => {
    const { db } = testDb;
    expect(await requestTelemetry(db, RACE)).toBe(true);
    expect(await requestTelemetry(db, RACE)).toBe(false);
    const send = vi.fn().mockResolvedValue("id");
    expect(await enqueueTelemetry(db, { send }, NOW)).toBe(1);
    expect(send).toHaveBeenCalledWith(
      "hydrate.telemetry",
      { sessionKey: RACE },
      { startAfter: NOW, singletonKey: `hydrate:telemetry:${RACE}` },
    );
    const queued = await db.select().from(sessions).where(eq(sessions.telemetryStatus, "queued"));
    expect(queued.map((s) => s.sessionKey)).toEqual([RACE]);
  });
});
