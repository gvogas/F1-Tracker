import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import type {
  Calendar,
  ConstructorStandings,
  DriverProfile,
  DriverSeason,
  DriverStandings,
  Home,
  Lap,
  Result,
  SeasonRaces,
  SessionDetail,
  TimingWindow,
} from "@slipstream/shared";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";
import { createHub } from "./liveHub.js";

/*
 * A small 2024 season, seen from 16 March 2024:
 * round 1 (2 Mar, settled) and round 2 (9 Mar) are done, round 3 is next, and there is a
 * testing meeting without a round before that. VER/PER drive for Red Bull, LEC/SAI for
 * Ferrari; Bearman replaces Sainz in round 2.
 */
const NOW = new Date("2024-03-16T12:00:00Z");
const Q1 = 100;
const R1 = 101;
const Q2 = 200;
const R2 = 201;
const FP3 = 300;
const TEST = 400;
const OUTLINE: Array<[number, number]> = [
  [0, 0],
  [1000, 0],
  [0, 0],
];

describe("REST routes", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  let app: FastifyInstance;
  let now = NOW;

  const get = async <T>(url: string, status = 200, headers: Record<string, string> = {}) => {
    const res = await app.inject({ url, headers });
    expect(res.statusCode, res.body).toBe(status);
    return { body: (res.body ? res.json() : undefined) as T, headers: res.headers };
  };

  beforeAll(async () => {
    testDb = await startTestDb();
    await seed();
    const env = loadEnv({ DATABASE_URL: testDb.url, LOG_LEVEL: "silent" });
    app = buildApp({ env, db: testDb.db, live: createHub(), now: () => now });
  });
  afterAll(async () => {
    await app?.close();
    await testDb?.stop();
  });

  async function seed() {
    const { db } = testDb;
    const at = (iso: string) => new Date(iso);
    await db.insert(schema.circuits).values({
      id: "bahrain",
      name: "Bahrain International Circuit",
      locality: "Sakhir",
      country: "Bahrain",
      outline: OUTLINE,
    });
    await db.insert(schema.teams).values([
      { id: "red_bull", name: "Red Bull", colour: "#3671c6" },
      { id: "ferrari", name: "Ferrari", colour: "#e8002d" },
      { id: "haas", name: "Haas F1 Team", colour: null },
    ]);
    const driver = (id: string, code: string, firstName: string, lastName: string) => ({
      id,
      code,
      firstName,
      lastName,
      nationality: null,
    });
    await db
      .insert(schema.drivers)
      .values([
        driver("max_verstappen", "VER", "Max", "Verstappen"),
        driver("perez", "PER", "Sergio", "Pérez"),
        driver("leclerc", "LEC", "Charles", "Leclerc"),
        driver("sainz", "SAI", "Carlos", "Sainz"),
        driver("bearman", "BEA", "Oliver", "Bearman"),
      ]);
    const meeting = (meetingKey: number, round: number | null, name: string, start: string) => ({
      meetingKey,
      season: 2024,
      round,
      name,
      circuitId: round === null ? null : "bahrain",
      dateStart: at(start),
    });
    await db
      .insert(schema.meetings)
      .values([
        meeting(1, 1, "Bahrain Grand Prix", "2024-02-29T11:30:00Z"),
        meeting(2, 2, "Saudi Arabian Grand Prix", "2024-03-07T13:30:00Z"),
        meeting(3, 3, "Australian Grand Prix", "2024-03-22T01:30:00Z"),
        meeting(4, null, "Testing", "2024-03-18T07:00:00Z"),
      ]);
    const session = (
      sessionKey: number,
      meetingKey: number,
      kind: "practice" | "qualifying" | "race",
      start: string,
    ) => ({
      sessionKey,
      meetingKey,
      kind,
      name: kind,
      startsAt: at(start),
      endsAt: new Date(at(start).getTime() + 2 * 3_600_000),
    });
    await db
      .insert(schema.sessions)
      .values([
        session(Q1, 1, "qualifying", "2024-03-01T16:00:00Z"),
        session(R1, 1, "race", "2024-03-02T15:00:00Z"),
        session(Q2, 2, "qualifying", "2024-03-08T17:00:00Z"),
        session(R2, 2, "race", "2024-03-09T17:00:00Z"),
        session(TEST, 4, "practice", "2024-03-18T07:00:00Z"),
        session(FP3, 3, "practice", "2024-03-22T01:30:00Z"),
      ]);
    await db
      .insert(schema.weatherForecasts)
      .values({ meetingKey: 3, at: at("2024-03-22T02:00:00Z"), tempC: 21, fetchedAt: NOW });

    const entry = (n: number, driverId: string, teamId: string) => ({
      driverNumber: n,
      driverId,
      teamId,
    });
    const rb = [entry(1, "max_verstappen", "red_bull"), entry(11, "perez", "red_bull")];
    const round1 = [...rb, entry(16, "leclerc", "ferrari"), entry(55, "sainz", "ferrari")];
    const round2 = [...rb, entry(16, "leclerc", "ferrari"), entry(38, "bearman", "ferrari")];
    // Practice for another team must not change the team a race driver is shown with.
    const practice = [entry(50, "bearman", "haas")];
    for (const [key, entries] of [
      [Q1, round1],
      [R1, round1],
      [Q2, round2],
      [R2, round2],
      [FP3, practice],
    ] as const) {
      await db
        .insert(schema.sessionEntries)
        .values(entries.map((e) => ({ sessionKey: key, ...e })));
    }

    const quali = (sessionKey: number, order: string[]) =>
      order.map((driverId, i) => ({
        sessionKey,
        driverId,
        position: i + 1,
        q1Ms: 90_000 + i,
        timeMs: 90_000 + i,
      }));
    const race = (
      sessionKey: number,
      driverId: string,
      position: number,
      grid: number,
      points: number,
      timeMs: number | null,
      status = "Finished",
    ) => ({ sessionKey, driverId, position, grid, points, timeMs, status });
    await db.insert(schema.results).values([
      ...quali(Q1, ["max_verstappen", "leclerc", "sainz", "perez"]),
      race(R1, "max_verstappen", 1, 1, 26, 5_504_742),
      race(R1, "perez", 2, 4, 18, 5_527_199),
      race(R1, "sainz", 3, 3, 15, 5_527_852),
      // Lapped: fewer laps, so a smaller time than the car ahead.
      race(R1, "leclerc", 4, 2, 12, 5_511_501, "Lapped"),
      ...quali(Q2, ["leclerc", "max_verstappen", "perez", "bearman"]),
      race(R2, "max_verstappen", 1, 2, 25, 4_843_273),
      race(R2, "leclerc", 2, 1, 18, 4_861_912),
      race(R2, "bearman", 3, 0, 15, 4_862_912),
      race(R2, "perez", 4, 3, 0, null, "Retired"),
    ]);

    const standing = (round: number, driverId: string, position: number, points: number) => ({
      season: 2024,
      round,
      driverId,
      position,
      points,
      wins: driverId === "max_verstappen" ? round : 0,
    });
    await db
      .insert(schema.driverStandings)
      .values([
        standing(1, "max_verstappen", 1, 26),
        standing(1, "perez", 2, 18),
        standing(1, "sainz", 3, 15),
        standing(1, "leclerc", 4, 12),
        standing(2, "max_verstappen", 1, 51),
        standing(2, "leclerc", 2, 30),
        standing(2, "perez", 3, 18),
        standing(2, "sainz", 4, 15),
        standing(2, "bearman", 5, 15),
      ]);
    await db.insert(schema.constructorStandings).values([
      { season: 2024, round: 1, teamId: "red_bull", position: 1, points: 44, wins: 1 },
      { season: 2024, round: 2, teamId: "ferrari", position: 2, points: 60, wins: 0 },
      { season: 2024, round: 2, teamId: "red_bull", position: 1, points: 69, wins: 2 },
    ]);

    await db.insert(schema.laps).values([
      { sessionKey: R1, driverId: "perez", lapNumber: 1, lapMs: 99_000 },
      {
        sessionKey: R1,
        driverId: "max_verstappen",
        lapNumber: 2,
        lapMs: 97_000,
        startedAt: at("2024-03-02T15:05:18.500Z"),
      },
      { sessionKey: R1, driverId: "max_verstappen", lapNumber: 1, lapMs: 98_000 },
    ]);
    await db
      .insert(schema.stints)
      .values({ sessionKey: R1, driverId: "perez", stintNumber: 1, compound: "SOFT" });
    await db
      .insert(schema.pitStops)
      .values({ sessionKey: R1, driverId: "perez", lapNumber: 12, durationMs: 24_300 });
    await db
      .insert(schema.raceControl)
      .values({ sessionKey: R1, at: at("2024-03-02T15:00:00Z"), message: "GREEN LIGHT" });
    await db
      .insert(schema.weather)
      .values({ sessionKey: R1, at: at("2024-03-02T15:00:00Z"), airC: 18.5, rainfall: false });
    const sample = (iso: string, driverId: string, position: number, gap: number | null) => ({
      sessionKey: R1,
      at: at(iso),
      driverId,
      position,
      gapToLeaderMs: gap,
      ...(gap === null ? { gapToLeaderLaps: 1 } : {}),
    });
    await db
      .insert(schema.timingSamples)
      .values([
        sample("2024-03-02T15:00:00Z", "perez", 5, 4000),
        sample("2024-03-02T15:01:00Z", "perez", 4, 3000),
        sample("2024-03-02T15:01:30Z", "max_verstappen", 1, 0),
        sample("2024-03-02T15:02:00Z", "perez", 3, 2000),
        sample("2024-03-02T15:03:00Z", "perez", 2, null),
      ]);
  }

  describe("calendar", () => {
    it("lists meetings by date with circuits, sessions and forecasts", async () => {
      const { body } = await get<Calendar>("/api/calendar/2024");
      expect(body.meetings.map((m) => [m.round, m.name])).toEqual([
        [1, "Bahrain Grand Prix"],
        [2, "Saudi Arabian Grand Prix"],
        [null, "Testing"],
        [3, "Australian Grand Prix"],
      ]);
      const [first, , testing, next] = body.meetings;
      expect(first?.circuit?.outline).toEqual(OUTLINE);
      expect(first?.sessions.map((s) => s.sessionKey)).toEqual([Q1, R1]);
      expect(first?.sessions[1]?.startsAt).toBe("2024-03-02T15:00:00.000Z");
      expect(testing?.circuit).toBeNull();
      expect(next?.forecast).toEqual([
        { at: "2024-03-22T02:00:00.000Z", tempC: 21, rainProb: null, windKmh: null },
      ]);
    });

    it("is empty for a season without data and rejects seasons before 2023", async () => {
      expect((await get<Calendar>("/api/calendar/2025")).body.meetings).toEqual([]);
      await get("/api/calendar/2022", 400);
      await get("/api/calendar/abc", 400);
    });
  });

  describe("sessions", () => {
    it("returns the session with meeting, circuit and entries", async () => {
      const { body } = await get<SessionDetail>(`/api/sessions/${R1}`);
      expect(body).toMatchObject({
        sessionKey: R1,
        kind: "race",
        telemetryStatus: "none",
        meeting: { round: 1, season: 2024 },
        circuit: { id: "bahrain" },
      });
      expect(body.entries.map((e) => [e.driverNumber, e.driver.code, e.team.id])).toEqual([
        [1, "VER", "red_bull"],
        [11, "PER", "red_bull"],
        [16, "LEC", "ferrari"],
        [55, "SAI", "ferrari"],
      ]);
    });

    it("returns laps by driver and number, without internal columns", async () => {
      const { body } = await get<Lap[]>(`/api/sessions/${R1}/laps`);
      expect(body.map((l) => [l.driverId, l.lapNumber])).toEqual([
        ["max_verstappen", 1],
        ["max_verstappen", 2],
        ["perez", 1],
      ]);
      expect(body[1]).toEqual({
        driverId: "max_verstappen",
        lapNumber: 2,
        lapMs: 97_000,
        s1Ms: null,
        s2Ms: null,
        s3Ms: null,
        pitOut: false,
        startedAt: "2024-03-02T15:05:18.500Z",
      });
    });

    it.each([
      ["stints", { driverId: "perez", stintNumber: 1, compound: "SOFT" }],
      ["pit-stops", { driverId: "perez", lapNumber: 12, durationMs: 24_300, at: null }],
      ["race-control", { at: "2024-03-02T15:00:00.000Z", message: "GREEN LIGHT" }],
      ["weather", { at: "2024-03-02T15:00:00.000Z", airC: 18.5, rainfall: false }],
    ])("returns %s", async (path, row) => {
      const { body } = await get<Array<Record<string, unknown>>>(`/api/sessions/${R1}/${path}`);
      expect(body).toHaveLength(1);
      expect(body[0]).toMatchObject(row);
      expect(body[0]).not.toHaveProperty("id");
      expect(body[0]).not.toHaveProperty("sessionKey");
    });

    it("returns results with gaps for lead-lap finishers only", async () => {
      const { body } = await get<Result[]>(`/api/sessions/${R1}/results`);
      expect(body.map((r) => [r.position, r.driver.code, r.team?.id, r.gapMs])).toEqual([
        [1, "VER", "red_bull", 0],
        [2, "PER", "red_bull", 22_457],
        [3, "SAI", "ferrari", 23_110],
        [4, "LEC", "ferrari", null],
      ]);
      const quali = (await get<Result[]>(`/api/sessions/${Q1}/results`)).body;
      expect(quali[1]).toMatchObject({ position: 2, q1Ms: 90_001, gapMs: null, points: null });
    });

    it("404s for an unknown session and 400s for a bad key", async () => {
      for (const path of ["", "/laps", "/results", "/weather"]) {
        const { body } = await get(`/api/sessions/999${path}`, 404);
        expect(body).toEqual({ statusCode: 404, error: "Not Found", message: "No session 999" });
      }
      await get("/api/sessions/abc", 400);
      await get("/api/sessions/99999999999", 400);
    });
  });

  describe("timing", () => {
    const timing = (from: string, to: string, status = 200) =>
      get<TimingWindow>(
        `/api/sessions/${R1}/timing?from=2024-03-02T${from}Z&to=2024-03-02T${to}Z`,
        status,
      );

    it("returns a half-open window plus each driver's state before it", async () => {
      const { body } = await timing("15:02:00", "15:03:00");
      expect(body.initial.map((s) => [s.driverId, s.position])).toEqual([
        ["max_verstappen", 1],
        ["perez", 4],
      ]);
      expect(body.samples.map((s) => [s.at, s.position])).toEqual([
        ["2024-03-02T15:02:00.000Z", 3],
      ]);
    });

    it("keeps laps down for lapped cars", async () => {
      const { body } = await timing("15:03:00", "15:04:00");
      expect(body.samples[0]).toMatchObject({ gapToLeaderMs: null, gapToLeaderLaps: 1 });
    });

    it("rejects missing, inverted and oversized windows", async () => {
      await get(`/api/sessions/${R1}/timing`, 400);
      await timing("15:03:00", "15:02:00", 400);
      await timing("15:00:00", "15:30:01", 400);
      await timing("15:00:00", "15:30:00");
    });
  });

  describe("standings", () => {
    it("returns the latest round with history and each driver's race team", async () => {
      const { body } = await get<DriverStandings>("/api/standings/2024/drivers");
      expect(body.round).toBe(2);
      expect(body.standings.map((s) => [s.position, s.driver.code, s.team?.id])).toEqual([
        [1, "VER", "red_bull"],
        [2, "LEC", "ferrari"],
        [3, "PER", "red_bull"],
        [4, "SAI", "ferrari"],
        [5, "BEA", "ferrari"],
      ]);
      expect(body.standings[1]?.history).toEqual([
        { round: 1, position: 4, points: 12 },
        { round: 2, position: 2, points: 30 },
      ]);
    });

    it("returns constructors, and an empty table before the season starts", async () => {
      const { body } = await get<ConstructorStandings>("/api/standings/2024/constructors");
      expect(body.standings.map((s) => [s.position, s.team.id, s.wins])).toEqual([
        [1, "red_bull", 2],
        [2, "ferrari", 0],
      ]);
      const empty = await get<ConstructorStandings>("/api/standings/2025/constructors");
      expect(empty.body).toEqual({ season: 2025, round: null, standings: [] });
    });
  });

  it("returns every race's results in calendar order", async () => {
    const { body } = await get<SeasonRaces>("/api/standings/2024/races");
    expect(body.races.map((r) => [r.meeting.round, r.sessionKey, r.results.length])).toEqual([
      [1, R1, 4],
      [2, R2, 4],
    ]);
    expect(body.races[1]?.results[3]).toEqual({
      driverId: "perez",
      position: 4,
      status: "Retired",
      points: 0,
    });
    expect((await get<SeasonRaces>("/api/standings/2025/races")).body.races).toEqual([]);
  });

  describe("drivers", () => {
    it("returns a profile with totals and seasons", async () => {
      const { body } = await get<DriverProfile>("/api/drivers/max_verstappen");
      expect(body).toMatchObject({
        driver: { code: "VER" },
        team: { id: "red_bull" },
        since: 2023,
        totals: { races: 2, wins: 2, podiums: 2, poles: 1, points: 51, dnfs: 0 },
        seasons: [{ season: 2024, championship: { position: 1, points: 51, wins: 2 } }],
      });
    });

    it("returns a season with rounds, averages and teammate records", async () => {
      const { body } = await get<DriverSeason>("/api/drivers/leclerc/seasons/2024");
      expect(body.stats).toEqual({
        races: 2,
        wins: 0,
        podiums: 1,
        poles: 1,
        points: 30,
        dnfs: 0,
        avgFinish: 3,
        avgGrid: 1.5,
      });
      expect(body.rounds.map((r) => [r.meeting.round, r.qualifying?.position])).toEqual([
        [1, 2],
        [2, 1],
      ]);
      expect(body.rounds[0]).toMatchObject({ sprint: null, race: { grid: 2, position: 4 } });
      expect(
        Object.fromEntries(body.teammates.map((t) => [t.driver.id, [t.qualifying, t.race]])),
      ).toEqual({
        sainz: [
          { won: 1, lost: 0 },
          { won: 0, lost: 1 },
        ],
        bearman: [
          { won: 1, lost: 0 },
          { won: 1, lost: 0 },
        ],
      });
    });

    it("leaves retirements out of the race head-to-head and counts them as DNFs", async () => {
      const { body } = await get<DriverSeason>("/api/drivers/perez/seasons/2024");
      expect(body.stats).toMatchObject({ races: 2, dnfs: 1, avgFinish: 2 });
      expect(body.teammates).toMatchObject([
        { driver: { id: "max_verstappen" }, race: { won: 0, lost: 1 } },
      ]);
    });

    it("ignores pit-lane starts in the average grid", async () => {
      const { body } = await get<DriverSeason>("/api/drivers/bearman/seasons/2024");
      expect(body.stats.avgGrid).toBeNull();
    });

    it("404s for an unknown driver, and is empty for a season they did not drive in", async () => {
      await get("/api/drivers/nobody", 404);
      const { body } = await get<DriverSeason>("/api/drivers/perez/seasons/2025");
      expect(body).toMatchObject({ team: null, championship: null, rounds: [], teammates: [] });
    });
  });

  describe("home", () => {
    it("returns the next session, leaders and the latest race", async () => {
      const { body } = await get<Home>("/api/home");
      expect(body.live).toBeNull();
      // The testing day on 18 March is skipped: its meeting has no round.
      expect(body.next).toMatchObject({ sessionKey: FP3, meeting: { round: 3 } });
      expect(body.next?.forecast).toHaveLength(1);
      expect(body.leaders).toMatchObject({ season: 2024, round: 2 });
      expect(body.leaders?.drivers[0]).toMatchObject({ points: 51, driver: { code: "VER" } });
      expect(body.latestRace?.session.sessionKey).toBe(R2);
      expect(body.latestRace?.podium.map((r) => r.driver.code)).toEqual(["VER", "LEC", "BEA"]);
      expect(
        body.latestRace?.battles.map((b) => [b.position, b.behind.driver.code, b.gapMs]),
      ).toEqual([
        [2, "BEA", 1000],
        [1, "LEC", 18_639],
      ]);
    });

    it("reports a running session as live", async () => {
      now = new Date("2024-03-22T02:00:00Z");
      try {
        const { body } = await get<Home>("/api/home");
        expect(body.live?.sessionKey).toBe(FP3);
        expect(body.next).toBeNull();
      } finally {
        now = NOW;
      }
    });
  });

  describe("caching", () => {
    const cacheControl = async (url: string) => (await get(url)).headers["cache-control"];

    it("caches settled data for longer than recent, empty or changing data", async () => {
      expect(await cacheControl(`/api/sessions/${R1}/laps`)).toContain("max-age=3600");
      expect(await cacheControl(`/api/sessions/${R2}/results`)).toContain("max-age=30"); // still under 7 days old
      expect(await cacheControl(`/api/sessions/${Q1}/laps`)).toContain("max-age=30"); // empty
      expect(await cacheControl("/api/standings/2024/drivers")).toContain("max-age=30");
      now = new Date("2025-01-02T00:00:00Z");
      try {
        expect(await cacheControl("/api/standings/2024/drivers")).toContain("max-age=3600");
        expect(await cacheControl("/api/calendar/2024")).toContain("max-age=3600");
        expect(await cacheControl("/api/calendar/2023")).toContain("max-age=30"); // empty
      } finally {
        now = NOW;
      }
    });

    it("answers 304 to a matching ETag, and never caches errors", async () => {
      const { headers } = await get(`/api/sessions/${R1}/laps`);
      expect(headers["x-request-id"]).toBeTruthy();
      await get(`/api/sessions/${R1}/laps`, 304, { "if-none-match": String(headers.etag) });
      expect((await get("/api/sessions/999", 404)).headers["cache-control"]).toBeUndefined();
    });
  });
});
