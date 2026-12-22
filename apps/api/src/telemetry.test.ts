import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TELEMETRY_CHANNEL, schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import type { SessionDetail, TelemetryPending, TelemetryWindow } from "@slipstream/shared";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";
import { createHub } from "./liveHub.js";

const { circuits, sessions } = schema;
const START = Date.parse("2024-03-02T15:00:00Z");
const iso = (offset: number) => new Date(START + offset).toISOString();
const [RACE, FUTURE] = [1, 2];
const TRANSFORM = { matrix: [1, 0, 0, 0, 1, 0], startFraction: 0.25, reversed: true, rms: 1.5 };

describe("telemetry", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  let app: FastifyInstance;
  let now = new Date("2024-03-10T00:00:00Z");

  const get = async <T>(key: number, query: Record<string, string>, status: number) => {
    const res = await app.inject({ url: `/api/sessions/${key}/telemetry`, query });
    expect(res.statusCode, res.body).toBe(status);
    return { body: res.json<T>(), headers: res.headers };
  };
  const minute = { from: iso(0), to: iso(60_000), kind: "location" };
  const pending = async (key: number) =>
    (await get<TelemetryPending>(key, minute, 202)).body.status;
  const row = async () =>
    (await testDb.db.select().from(sessions).where(eq(sessions.sessionKey, RACE)))[0]!;
  const set = (values: Partial<typeof sessions.$inferInsert>) =>
    testDb.db.update(sessions).set(values).where(eq(sessions.sessionKey, RACE));

  beforeAll(async () => {
    testDb = await startTestDb();
    const { db } = testDb;
    await db.insert(schema.teams).values({ id: "ferrari", name: "Ferrari" });
    await db.insert(schema.drivers).values([
      { id: "leclerc", code: "LEC", firstName: "Charles", lastName: "Leclerc" },
      { id: "sainz", code: "SAI", firstName: "Carlos", lastName: "Sainz" },
    ]);
    await db
      .insert(circuits)
      .values({ id: "bahrain", name: "Bahrain", openf1Transform: TRANSFORM });
    await db.insert(schema.meetings).values({
      meetingKey: 1,
      season: 2024,
      round: 1,
      name: "Bahrain Grand Prix",
      circuitId: "bahrain",
      dateStart: new Date(START),
    });
    const session = (sessionKey: number, startsAt: number) => ({
      sessionKey,
      meetingKey: 1,
      kind: "race" as const,
      name: "Race",
      startsAt: new Date(startsAt),
      endsAt: new Date(startsAt + 7_200_000),
    });
    await db
      .insert(sessions)
      .values([session(RACE, START), session(FUTURE, START + 30 * 86_400_000)]);
    await db.insert(schema.sessionEntries).values([
      { sessionKey: RACE, driverNumber: 16, driverId: "leclerc", teamId: "ferrari" },
      { sessionKey: FUTURE, driverNumber: 16, driverId: "leclerc", teamId: "ferrari" },
    ]);
    const env = loadEnv({ DATABASE_URL: testDb.url, LOG_LEVEL: "silent" });
    app = buildApp({ env, db, live: createHub(), now: () => now });
  });
  afterAll(async () => {
    await app?.close();
    await testDb?.stop();
  });

  it("queues a session once and tells the worker", async () => {
    const heard = vi.fn();
    await testDb.sql.listen(TELEMETRY_CHANNEL, heard);
    const first = await get<TelemetryPending>(RACE, minute, 202);
    expect(first.body).toEqual({ status: "queued" });
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(await pending(RACE)).toBe("queued");
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(String(RACE)));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("rests a failed session for ten minutes before trying again", async () => {
    await set({ telemetryStatus: "failed", lastAccessedAt: now });
    expect(await pending(RACE)).toBe("failed");
    now = new Date(now.getTime() + 11 * 60_000);
    expect(await pending(RACE)).toBe("queued");
  });

  it("does not queue a session that has not been run", async () => {
    expect(await pending(FUTURE)).toBe("unavailable");
  });

  it("returns the chunks that touch the window", async () => {
    await set({ telemetryStatus: "ready", lastAccessedAt: null });
    const chunk = (driverId: string, offset: number) => ({
      sessionKey: RACE,
      driverId,
      t0: new Date(START + offset),
      n: 2,
      dt: [0, 250],
    });
    await testDb.db
      .insert(schema.locationChunks)
      .values(
        [
          chunk("leclerc", -60_001),
          chunk("leclerc", -30_000),
          chunk("leclerc", 30_000),
          chunk("leclerc", 60_000),
          chunk("sainz", 0),
        ].map((c) => ({ ...c, xs: [1, 2], ys: [3, 4] })),
      );
    const car = { speed: [300, 301], throttle: [100, 100], brake: [0, 0], gear: [8, 8] };
    await testDb.db
      .insert(schema.carChunks)
      .values({ ...chunk("sainz", 0), ...car, rpm: [11_000, 11_100], drs: [0, 12] });

    const { body, headers } = await get<TelemetryWindow>(RACE, minute, 200);
    expect(body.transform).toEqual(TRANSFORM);
    expect(body.car).toEqual([]);
    expect(body.location.map((c) => [c.driverId, c.t0])).toEqual([
      ["leclerc", iso(-30_000)],
      ["leclerc", iso(30_000)],
      ["sainz", iso(0)],
    ]);
    expect(body.location[0]).toEqual({
      driverId: "leclerc",
      t0: iso(-30_000),
      dt: [0, 250],
      xs: [1, 2],
      ys: [3, 4],
    });
    expect(headers["cache-control"]).toMatch("max-age");
    expect((await row()).lastAccessedAt).toEqual(now);

    const one = await get<TelemetryWindow>(RACE, { ...minute, drivers: "sainz" }, 200);
    expect(one.body.location).toHaveLength(1);
    const cars = await get<TelemetryWindow>(RACE, { ...minute, kind: "car" }, 200);
    expect(cars.body.car).toMatchObject([{ driverId: "sainz", rpm: [11_000, 11_100] }]);
    expect(cars.body.location).toEqual([]);
  });

  it("rejects bad windows and unknown sessions", async () => {
    await get(RACE, { ...minute, to: iso(31 * 60_000) }, 400);
    await get(RACE, { ...minute, from: iso(90_000) }, 400);
    await get(RACE, { ...minute, kind: "position" }, 400);
    await get(99, minute, 404);
  });

  it("says where a lap starts on the outline", async () => {
    const res = await app.inject({ url: `/api/sessions/${RACE}` });
    expect(res.json<SessionDetail>().start).toEqual({ fraction: 0.25, reversed: true });
  });
});
