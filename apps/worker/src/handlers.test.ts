import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { PgBoss } from "pg-boss";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import {
  handleCalendar,
  handleForecasts,
  handleSessionLight,
  handleStandings,
} from "./handlers.js";
import { ensureQueues, type JobSender } from "./schedule.js";
import { createUpstreamClient } from "./upstream/client.js";

const { meetings, sessions, circuits, driverStandings, constructorStandings, ingestionRuns } =
  schema;
const JOL = "https://api.jolpi.ca/ergast/f1";
const fx = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../packages/shared/test/fixtures/jolpica/${name}.json`, import.meta.url),
      "utf8",
    ),
  ) as JsonBodyType;
const emptyLists = { MRData: { StandingsTable: { StandingsLists: [] } } };
const silent = { info() {}, warn() {}, error() {} };

const server = setupServer();

describe("handlers", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  let boss: PgBoss;
  const limits = { perSecond: 1000 };
  const mk = (name: "openf1" | "jolpica" | "openmeteo", baseUrl: string) =>
    createUpstreamClient({ name, baseUrl, limits, maxRetries: 0 });
  const clients = {
    openf1: mk("openf1", "https://api.openf1.org/v1"),
    jolpica: mk("jolpica", JOL),
    openmeteo: mk("openmeteo", "https://api.open-meteo.com"),
  };

  beforeAll(async () => {
    testDb = await startTestDb();
    boss = new PgBoss({ connectionString: testDb.url, schema: "pgboss" });
    await boss.start();
    await ensureQueues(boss);
    server.listen({ onUnhandledRequest: "error" });
  });
  afterAll(async () => {
    server.close();
    await boss?.stop({ graceful: false });
    await testDb?.stop();
  });
  beforeEach(async () => {
    const db = testDb.db;
    await db.delete(driverStandings);
    await db.delete(constructorStandings);
    await db.delete(sessions);
    await db.delete(meetings);
    await db.delete(circuits);
    await db.delete(ingestionRuns);
    await db.execute(sql`delete from pgboss.job`);
  });
  afterEach(() => server.resetHandlers());

  async function seedWeekend(raceStart: Date, raceEnd: Date) {
    await testDb.db.insert(meetings).values({
      meetingKey: 1229,
      season: 2024,
      round: 2,
      name: "Saudi Arabian Grand Prix",
      dateStart: new Date(raceStart.getTime() - 2 * 86_400_000),
    });
    await testDb.db.insert(sessions).values([
      {
        sessionKey: 1,
        meetingKey: 1229,
        kind: "practice",
        name: "Practice 1",
        startsAt: new Date(raceStart.getTime() - 2 * 86_400_000),
        endsAt: new Date(raceStart.getTime() - 2 * 86_400_000 + 3_600_000),
      },
      {
        sessionKey: 2,
        meetingKey: 1229,
        kind: "race",
        name: "Race",
        startsAt: raceStart,
        endsAt: raceEnd,
      },
    ]);
  }

  const deps = () => ({ db: testDb.db, sender: boss, ...clients, log: silent });
  const createdJobs = async (queue: string) =>
    (await testDb.db.execute(
      sql`select singleton_key, start_after, data from pgboss.job where name = ${queue} and state = 'created' order by singleton_key`,
    )) as unknown as Array<{ singleton_key: string; start_after: string }>;

  it("re-enqueues a deferred sync:session-light at deferredUntil under the same singleton key", async () => {
    const t = Date.now();
    await seedWeekend(new Date(t - 10 * 60_000), new Date(t + 3_600_000));
    await boss.send(
      "sync.session-light",
      { sessionKey: 2 },
      { singletonKey: "sync:session-light:2" },
    );
    const jobs = await boss.fetch<{ sessionKey: number }>("sync.session-light");
    expect(jobs).toHaveLength(1);
    await handleSessionLight(deps(), jobs);
    const created = await createdJobs("sync.session-light");
    expect(created).toHaveLength(1);
    expect(created[0]?.singleton_key).toBe("sync:session-light:2");
    expect(new Date(created[0]!.start_after).getTime()).toBe(t + 3_600_000 + 30 * 60_000);
  });

  it("scheduled session-light throws while OpenF1 has nothing for the session", async () => {
    await seedWeekend(new Date("2024-03-09T15:00:00Z"), new Date("2024-03-09T17:00:00Z"));
    server.use(
      http.get(/api\.openf1\.org/, () => new HttpResponse(null, { status: 404 })),
      http.get(`${JOL}/2024/drivers.json`, () => HttpResponse.json(fx("drivers-2024"))),
      http.get(`${JOL}/2024/constructors.json`, () => HttpResponse.json(fx("constructors-2024"))),
      http.get(`${JOL}/2024/2/results.json`, () => HttpResponse.json(fx("results-2024-r2"))),
    );
    await expect(handleSessionLight(deps(), [{ data: { sessionKey: 2 } }])).rejects.toThrow(
      /no drivers or laps/,
    );
    const runs = await testDb.db.select().from(ingestionRuns);
    expect(runs.map((r) => r.status)).toEqual(["incomplete"]);
  });

  it("calendar also syncs next season from November, and survives it failing", async () => {
    const years: string[] = [];
    server.use(
      http.get(/api\.openf1\.org/, () => new HttpResponse(null, { status: 404 })),
      http.get(`${JOL}/:file`, ({ params }) => {
        const file = String(params.file);
        years.push(file);
        return file === "2027.json"
          ? new HttpResponse(null, { status: 404 })
          : HttpResponse.json({ MRData: { RaceTable: { Races: [] } } });
      }),
    );
    await handleCalendar(deps(), new Date("2026-10-31T04:00:00Z"));
    expect(years).toEqual(["2026.json"]);
    await handleCalendar(deps(), new Date("2026-11-01T04:00:00Z"));
    expect(years).toEqual(["2026.json", "2026.json", "2027.json"]);
  });

  it("scheduled standings throws while Jolpica has not published the round", async () => {
    await seedWeekend(new Date("2024-03-09T15:00:00Z"), new Date("2024-03-09T17:00:00Z"));
    server.use(
      http.get(`${JOL}/2024/2/driverStandings.json`, () => HttpResponse.json(emptyLists)),
      http.get(`${JOL}/2024/2/constructorStandings.json`, () => HttpResponse.json(emptyLists)),
    );
    await expect(handleStandings(deps(), [{ data: { sessionKey: 2 } }])).rejects.toThrow(
      /not published/,
    );
    const runs = await testDb.db
      .select()
      .from(ingestionRuns)
      .where(eq(ingestionRuns.job, "sync:standings"));
    expect(runs.map((r) => r.status)).toEqual(["failed"]);
    expect(await createdJobs("sync.session-light")).toHaveLength(0);
  });

  it("after standings succeed, enqueues session-light for every session of the meeting", async () => {
    await seedWeekend(new Date("2024-03-09T15:00:00Z"), new Date("2024-03-09T17:00:00Z"));
    server.use(
      http.get(`${JOL}/2024/2/driverStandings.json`, () =>
        HttpResponse.json(fx("driverStandings-2024-r2")),
      ),
      http.get(`${JOL}/2024/2/constructorStandings.json`, () =>
        HttpResponse.json(fx("constructorStandings-2024-r2")),
      ),
    );
    const now = new Date("2026-01-01T00:00:00Z");
    const sent: Array<{
      name: string;
      data: object;
      options: { startAfter: Date; singletonKey: string };
    }> = [];
    const sender: JobSender = {
      send: (name, data, options) => {
        sent.push({ name, data, options });
        return Promise.resolve(null);
      },
    };
    await handleStandings({ ...deps(), sender }, [{ data: { sessionKey: 2 } }], now);
    expect(sent.map((s) => s.options.singletonKey).sort()).toEqual([
      "sync:session-light:1",
      "sync:session-light:2",
    ]);
    expect(sent.every((s) => s.name === "sync.session-light" && s.options.startAfter === now)).toBe(
      true,
    );
    expect(await testDb.db.select().from(driverStandings)).not.toHaveLength(0);
  });

  it("forecasts: one meeting failing does not stop the others; all failing fails the job", async () => {
    const t = Date.now();
    await testDb.db.insert(circuits).values({ id: "c", name: "C", lat: 1, lng: 2 });
    for (const k of [1, 2]) {
      await testDb.db.insert(meetings).values({
        meetingKey: k,
        season: 2024,
        round: k,
        name: `M${k}`,
        circuitId: "c",
        dateStart: new Date(t + k * 86_400_000),
      });
      await testDb.db.insert(sessions).values({
        sessionKey: k,
        meetingKey: k,
        kind: "race",
        name: "Race",
        startsAt: new Date(t + k * 86_400_000),
        endsAt: new Date(t + k * 86_400_000 + 7_200_000),
      });
    }
    const seen: number[] = [];
    const partial = ((_d: unknown, key: number) => {
      seen.push(key);
      return key === 1 ? Promise.reject(new Error("boom")) : Promise.resolve({ hours: 1 });
    }) as never;
    expect(await handleForecasts(deps(), new Date(t), partial)).toEqual({ ok: 1, failed: 1 });
    expect(seen).toEqual([1, 2]);
    const allFail = (() => Promise.reject(new Error("all down"))) as never;
    await expect(handleForecasts(deps(), new Date(t), allFail)).rejects.toThrow("all down");
  });
});
