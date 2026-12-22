import { readFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { formatLapTime } from "@slipstream/shared";
import { createUpstreamClient } from "../upstream/client.js";
import { memoizeClient } from "../upstream/memo.js";
import { syncSessionLight } from "./syncSessionLight.js";

const {
  drivers,
  teams,
  meetings,
  sessions,
  sessionEntries,
  unresolvedEntries,
  laps,
  stints,
  pitStops,
  timingSamples,
  raceControl,
  weather,
  results,
  ingestionRuns,
} = schema;

function fixture(path: string): JsonBodyType {
  const url = new URL(`../../../../packages/shared/test/fixtures/${path}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as JsonBodyType;
}

const OF1 = "https://api.openf1.org/v1";
const JOL = "https://api.jolpi.ca/ergast/f1";
const fx = (name: string) => fixture(`openf1/${name}-9472.json`) as Array<Record<string, unknown>>;
const lapFx = fx("laps");
const emptyRaces = { MRData: { RaceTable: { Races: [] } } };

// Not recorded: hand-written in OpenF1's /position shape.
const positionRows = [
  [1, "2024-03-02T14:03:36.000000+00:00", 1],
  [11, "2024-03-02T14:03:36.000000+00:00", 5],
  [11, "2024-03-02T23:00:00.000000+00:00", 3],
].map(([driver_number, date, position]) => ({
  meeting_key: 1229,
  session_key: 9472,
  driver_number,
  date,
  position,
}));
const sampleCount = fx("intervals").length + positionRows.length;

type Body = JsonBodyType;
const openf1Routes = (over: Record<string, Body | Response> = {}) =>
  ["drivers", "laps", "stints", "pit", "intervals", "position", "race_control", "weather"].map(
    (ep) =>
      http.get(`${OF1}/${ep}`, () => {
        openf1Hits++;
        const body = over[ep] ?? (ep === "position" ? positionRows : fx(ep));
        return body instanceof Response ? body : HttpResponse.json(body);
      }),
  );
const jolpicaRoutes = () => [
  http.get(`${JOL}/2024/drivers.json`, () =>
    HttpResponse.json(fixture("jolpica/drivers-2024.json")),
  ),
  http.get(`${JOL}/2024/constructors.json`, () =>
    HttpResponse.json(fixture("jolpica/constructors-2024.json")),
  ),
  http.get(`${JOL}/2024/1/results.json`, () =>
    HttpResponse.json(fixture("jolpica/results-2024-r1.json")),
  ),
];

let openf1Hits = 0;
const server = setupServer();
const silent = { info() {}, warn() {}, error() {} };

describe("syncSessionLight", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  const limits = { perSecond: 1000 };
  const openf1 = createUpstreamClient({ name: "openf1", baseUrl: OF1, limits });
  const fastFail = createUpstreamClient({ name: "openf1", baseUrl: OF1, limits, maxRetries: 1 });
  const jolpica = createUpstreamClient({ name: "jolpica", baseUrl: JOL, limits });

  beforeAll(async () => {
    testDb = await startTestDb();
    server.listen({ onUnhandledRequest: "error" });
  });
  afterAll(async () => {
    server.close();
    await testDb?.stop();
  });
  beforeEach(async () => {
    openf1Hits = 0;
    const db = testDb.db;
    await db.delete(sessions);
    await db.delete(meetings);
    await db.delete(drivers);
    await db.delete(teams);
    await db.delete(ingestionRuns);
    await seed(1, "race");
    server.use(...openf1Routes(), ...jolpicaRoutes());
  });
  afterEach(() => server.resetHandlers());

  async function seed(round: number | null, kind: "race" | "sprint" | "practice" | "qualifying") {
    await testDb.db.delete(sessions);
    await testDb.db.delete(meetings);
    await testDb.db.insert(meetings).values({
      meetingKey: 1229,
      season: 2024,
      round,
      name: "Bahrain Grand Prix",
      dateStart: new Date("2024-02-29T11:30:00Z"),
    });
    await testDb.db.insert(sessions).values({
      sessionKey: 9472,
      meetingKey: 1229,
      kind,
      name: "Race",
      startsAt: new Date("2024-03-02T15:00:00Z"),
      endsAt: new Date("2024-03-02T17:00:00Z"),
    });
  }

  const run = (client = openf1, now?: () => Date) =>
    syncSessionLight(
      { db: testDb.db, openf1: client, jolpica, log: silent, ...(now ? { now } : {}) },
      9472,
    );
  const count = async () => ({
    laps: (await testDb.db.select().from(laps)).length,
    stints: (await testDb.db.select().from(stints)).length,
    pits: (await testDb.db.select().from(pitStops)).length,
    samples: (await testDb.db.select().from(timingSamples)).length,
    raceControl: (await testDb.db.select().from(raceControl)).length,
    weather: (await testDb.db.select().from(weather)).length,
    results: (await testDb.db.select().from(results)).length,
  });

  it("stores laps, stints, pits, samples, race control, weather and results", async () => {
    const r = await run();
    const resolvedLaps = lapFx.filter((l) => l.driver_number === 1 || l.driver_number === 11);
    expect(r).toMatchObject({
      laps: resolvedLaps.length,
      stints: fx("stints").length,
      pits: 4,
      samples: sampleCount,
      raceControl: fx("race_control").length,
      weather: fx("weather").length,
      results: 20,
    });
    expect(await count()).toEqual({
      laps: r && "laps" in r ? r.laps : -1,
      stints: fx("stints").length,
      pits: 4,
      samples: sampleCount,
      raceControl: fx("race_control").length,
      weather: fx("weather").length,
      results: 20,
    });
  });

  it("writes entries, drivers and teams with colours", async () => {
    await run();
    const entries = await testDb.db.select().from(sessionEntries);
    expect(entries.length).toBeGreaterThanOrEqual(18);
    const ver = entries.find((e) => e.driverNumber === 1);
    expect(ver).toMatchObject({ driverId: "max_verstappen", teamId: "red_bull" });
    const [d] = await testDb.db.select().from(drivers).where(eq(drivers.id, "max_verstappen"));
    expect(d).toMatchObject({ code: "VER", firstName: "Max", lastName: "Verstappen" });
    expect(d?.headshotUrl).toBe(fx("drivers").find((x) => x.driver_number === 1)?.headshot_url);
    const [t] = await testDb.db.select().from(teams).where(eq(teams.id, "red_bull"));
    expect(t?.colour).toBe("#3671c6");
  });

  it("maps lap, interval, pit and weather values", async () => {
    await run();
    const fastest = Math.min(
      ...lapFx
        .map((l) => l.lap_duration)
        .filter((d): d is number => typeof d === "number")
        .map((d) => Math.round(d * 1000)),
    );
    const stored = Math.min(
      ...(await testDb.db.select().from(laps))
        .map((l) => l.lapMs)
        .filter((m): m is number => m !== null),
    );
    expect(formatLapTime(stored)).toBe(formatLapTime(fastest));
    const pit = (await testDb.db.select().from(pitStops)).find(
      (p) => p.driverId === "max_verstappen" && p.lapNumber === 17,
    );
    expect(pit?.durationMs).toBe(25000);
    const w = await testDb.db.select().from(weather);
    expect(w.every((x) => x.rainfall === false)).toBe(true);
    const [res] = await testDb.db.select().from(results).where(eq(results.position, 1));
    expect(res).toMatchObject({ driverId: "max_verstappen", grid: 1, timeMs: 5504742, points: 26 });
  });

  it("is idempotent: same counts on a second run, no duplicate rows", async () => {
    const first = await run();
    const before = await count();
    expect(await run()).toEqual(first);
    expect(await count()).toEqual(before);
  });

  it("stores positions, carried onto every later interval sample", async () => {
    await run();
    const rows = await testDb.db
      .select()
      .from(timingSamples)
      .where(eq(timingSamples.driverId, "perez"))
      .orderBy(asc(timingSamples.at));
    expect(rows[0]).toMatchObject({ position: 5, gapToLeaderMs: null });
    expect(rows.slice(1, -1).every((r) => r.position === 5)).toBe(true);
    expect(rows.at(-1)).toMatchObject({ position: 3, gapToLeaderMs: rows.at(-2)?.gapToLeaderMs });
  });

  it.each(["intervals", "position"])(
    "keeps stored samples when a re-run gets no %s",
    async (endpoint) => {
      await run();
      const before = await testDb.db.select().from(timingSamples);
      server.use(...openf1Routes({ [endpoint]: [] }));
      expect(await run()).toMatchObject({ samples: 0 });
      expect(await testDb.db.select().from(timingSamples)).toEqual(before);
    },
  );

  it("keeps a stored headshot when OpenF1 stops sending one", async () => {
    await run();
    const drv = fx("drivers").map((d) => ({ ...d, headshot_url: null }));
    server.use(...openf1Routes({ drivers: drv as Body }));
    await run();
    const [d] = await testDb.db.select().from(drivers).where(eq(drivers.id, "max_verstappen"));
    expect(d?.headshotUrl).toMatch(/^https:/);
  });

  it.each(["drivers", "laps"])("reports incomplete when OpenF1 has no %s yet", async (endpoint) => {
    server.use(...openf1Routes({ [endpoint]: [] }));
    const r = await run();
    expect(r).toMatchObject({ incomplete: expect.stringContaining(endpoint) as string });
    const [row] = await testDb.db.select().from(ingestionRuns);
    expect(row).toMatchObject({ status: "incomplete" });
    expect(row?.error).toContain(endpoint);
  });

  it("stores position samples when there are no intervals (practice, qualifying)", async () => {
    server.use(
      ...openf1Routes({
        intervals: new Response(null, { status: 404 }),
      }),
    );
    expect(await run()).toMatchObject({ samples: positionRows.length });
    expect((await count()).samples).toBe(positionRows.length);
  });

  it("treats an OpenF1 404 (no rows) as empty: samples untouched, other tables written", async () => {
    server.use(
      ...openf1Routes({
        intervals: new Response(null, { status: 404 }),
        position: new Response(null, { status: 404 }),
      }),
    );
    const r = await run();
    expect(r).toMatchObject({ samples: 0 });
    const c = await count();
    expect(c.samples).toBe(0);
    expect(c.laps).toBe(lapFx.length);
    expect(c.weather).toBeGreaterThan(0);
    const [row] = await testDb.db
      .select()
      .from(ingestionRuns)
      .where(eq(ingestionRuns.job, "sync:session-light"));
    expect(row?.status).toBe("succeeded");
  });

  it("leaves existing laps untouched when the laps endpoint returns []", async () => {
    await run();
    const before = await count();
    server.use(...openf1Routes({ laps: [] }));
    const second = await run();
    expect(second).toMatchObject({ laps: 0 });
    expect((await count()).laps).toBe(before.laps);
  });

  it("rejects, records failed, and writes nothing when race_control keeps failing", async () => {
    await run();
    const before = await count();
    await testDb.db.delete(ingestionRuns);
    server.use(...openf1Routes({ race_control: new Response(null, { status: 500 }) }));
    await expect(run(fastFail)).rejects.toThrow(/500/);
    const [row] = await testDb.db.select().from(ingestionRuns);
    expect(row?.status).toBe("failed");
    expect(await count()).toEqual(before);
  });

  it("succeeds on re-run once the upstream failure clears", async () => {
    server.use(...openf1Routes({ race_control: new Response(null, { status: 500 }) }));
    await expect(run(fastFail)).rejects.toThrow(/500/);
    server.resetHandlers();
    server.use(...openf1Routes(), ...jolpicaRoutes());
    const r = await run();
    expect(r).toMatchObject({ raceControl: fx("race_control").length });
    expect(await count()).toMatchObject({
      raceControl: fx("race_control").length,
      weather: fx("weather").length,
    });
    const runs = await testDb.db
      .select()
      .from(ingestionRuns)
      .where(eq(ingestionRuns.job, "sync:session-light"));
    expect(runs.map((x) => x.status).sort()).toEqual(["failed", "succeeded"]);
  });

  it("fetches each Jolpica path once across sessions of a round via the memoised client", async () => {
    await testDb.db.insert(sessions).values({
      sessionKey: 9473,
      meetingKey: 1229,
      kind: "practice",
      name: "Practice 1",
      startsAt: new Date("2024-03-01T11:30:00Z"),
      endsAt: new Date("2024-03-01T12:30:00Z"),
    });
    const hits = new Map<string, number>();
    server.use(
      http.get(/api\.jolpi\.ca/, ({ request }) => {
        const p = new URL(request.url).pathname;
        hits.set(p, (hits.get(p) ?? 0) + 1);
        const name = p.includes("drivers")
          ? "drivers-2024"
          : p.includes("constructors")
            ? "constructors-2024"
            : "results-2024-r1";
        return HttpResponse.json(fixture(`jolpica/${name}.json`));
      }),
    );
    const memo = memoizeClient(jolpica);
    for (const key of [9472, 9473]) {
      await syncSessionLight({ db: testDb.db, openf1, jolpica: memo, log: silent }, key);
    }
    expect([...hits.values()]).toEqual([1, 1, 1]);
    expect(hits.size).toBe(3);
  });

  it("fails on a fresh session without writing any laps", async () => {
    server.use(...openf1Routes({ race_control: new Response(null, { status: 500 }) }));
    await expect(run(fastFail)).rejects.toThrow();
    expect((await count()).laps).toBe(0);
    expect(await testDb.db.select().from(sessionEntries)).toHaveLength(0);
  });

  it("skips rows for unresolved drivers and counts them", async () => {
    const drv = fx("drivers").map((d) =>
      d.driver_number === 11 ? { ...d, last_name: "Nobody" } : d,
    );
    server.use(...openf1Routes({ drivers: drv as Body }));
    const r = await run();
    expect(r).toMatchObject({ unresolved: 1 });
    const own = lapFx.filter((l) => l.driver_number === 1).length;
    expect(r).toMatchObject({ laps: own, pits: 2 });
    const un = await testDb.db.select().from(unresolvedEntries);
    expect(un.map((u) => u.driverNumber)).toEqual([11]);
  });

  it("resolves a season driver missing from the round's results via a teammate's team", async () => {
    // #11 renamed to a 2024 season driver who did not race round 1 (Bearman).
    const drv = fx("drivers").map((d) =>
      d.driver_number === 11 ? { ...d, last_name: "Bearman" } : d,
    );
    server.use(...openf1Routes({ drivers: drv as Body }));
    const r = await run();
    expect(r).toMatchObject({ unresolved: 0 });
    const entries = await testDb.db.select().from(sessionEntries);
    const e11 = entries.find((e) => e.driverNumber === 11);
    const e1 = entries.find((e) => e.driverNumber === 1);
    expect(e11?.driverId).toBe("bearman");
    expect(e11?.teamId).toBe(e1?.teamId);
  });

  it("walks back to the previous round when this round's results are empty", async () => {
    await seed(2, "race");
    server.use(http.get(`${JOL}/2024/2/results.json`, () => HttpResponse.json(emptyRaces)));
    const r = await run();
    expect(r).toMatchObject({ results: 0 });
    expect("incomplete" in r && r.incomplete).toMatch(/no results/);
    expect(await testDb.db.select().from(sessionEntries)).not.toHaveLength(0);
  });

  it("uses last season's field before the first race, with this season's teams", async () => {
    const db = testDb.db;
    // The same weekend a year later: Jolpica knows the calendar and the teams, but no results.
    await seed(1, "practice");
    await db.insert(meetings).values({
      meetingKey: 1200,
      season: 2023,
      round: 1,
      name: "Last season",
      dateStart: new Date("2023-11-24T00:00:00Z"),
    });
    const ferrariFor11 = fx("drivers").map((d) =>
      d.driver_number === 11 ? { ...d, team_name: "Ferrari", team_colour: "E80020" } : d,
    );
    server.use(
      ...openf1Routes({ drivers: ferrariFor11 as Body }),
      http.get(`${JOL}/2024/drivers.json`, () =>
        HttpResponse.json({ MRData: { DriverTable: { Drivers: [] } } }),
      ),
      http.get(`${JOL}/2024/1/results.json`, () => HttpResponse.json(emptyRaces)),
      http.get(`${JOL}/2023/1/results.json`, () =>
        HttpResponse.json(fixture("jolpica/results-2024-r1.json")),
      ),
    );
    const r = await run();
    expect(r).toMatchObject({ unresolved: 0 });
    expect((r as { laps: number }).laps).toBeGreaterThan(0);
    const entries = await db.select().from(sessionEntries);
    expect(entries.find((e) => e.driverNumber === 11)?.teamId).toBe("ferrari");
    expect(entries.find((e) => e.driverNumber === 1)?.teamId).toBe("red_bull");
    // The feed's colours cannot be trusted to a team while drivers may have moved.
    expect((await db.select().from(teams)).every((t) => t.colour === null)).toBe(true);
  });

  it("fetches sprint results for sprint sessions", async () => {
    await seed(1, "sprint");
    const races = (
      fixture("jolpica/results-2024-r1.json") as {
        MRData: { RaceTable: { Races: Array<Record<string, unknown>> } };
      }
    ).MRData.RaceTable.Races;
    const body = {
      MRData: {
        RaceTable: {
          Races: races.map(({ Results, ...rest }) => ({ ...rest, SprintResults: Results })),
        },
      },
    };
    server.use(http.get(`${JOL}/2024/1/sprint.json`, () => HttpResponse.json(body)));
    expect(await run()).toMatchObject({ results: 20 });
  });

  it("fetches qualifying results with segment times", async () => {
    await seed(1, "qualifying");
    const race = (
      fixture("jolpica/results-2024-r1.json") as {
        MRData: { RaceTable: { Races: Array<{ Results: Array<Record<string, unknown>> }> } };
      }
    ).MRData.RaceTable.Races[0]!;
    const { Results, ...rest } = race;
    const QualifyingResults = Results.map(({ number, position, Driver, Constructor }, i) => ({
      number,
      position,
      Driver,
      Constructor,
      Q1: "1:30.031",
      ...(i < 10 ? { Q2: "1:29.374" } : {}),
    }));
    const body = {
      MRData: { RaceTable: { Races: [{ ...rest, QualifyingResults }] } },
    } as unknown as Body;
    server.use(http.get(`${JOL}/2024/1/qualifying.json`, () => HttpResponse.json(body)));
    expect(await run()).toMatchObject({ results: 20 });
    const [pole] = await testDb.db.select().from(results).where(eq(results.position, 1));
    expect(pole).toMatchObject({ q1Ms: 90_031, q2Ms: 89_374, q3Ms: null, timeMs: 89_374 });
    expect(pole?.points).toBeNull();
  });

  it("does not fetch results for practice sessions", async () => {
    await seed(1, "practice");
    expect(await run()).toMatchObject({ results: 0 });
  });

  it("skips sessions whose meeting has no round without calling upstream", async () => {
    await seed(null, "practice");
    const r = await run();
    expect(r).toEqual({
      laps: 0,
      stints: 0,
      pits: 0,
      samples: 0,
      raceControl: 0,
      weather: 0,
      results: 0,
      unresolved: 0,
    });
    expect(openf1Hits).toBe(0);
  });

  it("defers without calling OpenF1 inside a live window", async () => {
    const now = new Date("2024-03-02T15:10:00Z");
    const r = await run(openf1, () => now);
    expect(r).toEqual({ deferredUntil: new Date("2024-03-02T17:30:00Z") });
    expect(openf1Hits).toBe(0);
  });
});
