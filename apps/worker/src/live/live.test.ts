import { http, HttpResponse, ws } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_CHANNEL, LIVE_HELLO_CHANNEL, schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import {
  LiveBatchDto,
  liveReducer,
  newLiveDriver,
  newLiveState,
  type LiveBatch,
  type LiveEvent,
  type LiveState,
} from "@slipstream/shared";
import { and, eq } from "drizzle-orm";
import { findLatestRace, loadTimeline, runReplayBroadcast } from "./broadcast.js";
import { resolveLiveEntries, runLiveSession } from "./liveSession.js";
import { createPublisher, type Publisher } from "./publisher.js";
import { createRecorder } from "./recorder.js";
import { findLiveSession, startLive } from "./supervisor.js";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const at = (iso: string) => new Date(iso);
const RACE = 9472;
const NEXT = 9480;
const RACE_START = Date.parse("2024-03-02T15:00:00Z");
const FEED = "https://feed.test/signalr";

let testDb: Awaited<ReturnType<typeof startTestDb>>;
const server = setupServer();

beforeAll(async () => {
  // The database first: starting its container talks HTTP to Docker, which msw would refuse.
  testDb = await startTestDb();
  server.listen({ onUnhandledRequest: "error" });
  const { db } = testDb;
  await db.insert(schema.teams).values([
    { id: "red_bull", name: "Red Bull", colour: "#3671c6" },
    { id: "ferrari", name: "Ferrari", colour: "#e8002d" },
  ]);
  await db.insert(schema.drivers).values([
    { id: "max_verstappen", code: "VER", firstName: "Max", lastName: "Verstappen" },
    { id: "leclerc", code: "LEC", firstName: "Charles", lastName: "Leclerc" },
  ]);
  await db.insert(schema.meetings).values([
    {
      meetingKey: 1229,
      season: 2024,
      round: 1,
      name: "Bahrain Grand Prix",
      dateStart: at("2024-02-29T00:00:00Z"),
    },
    {
      meetingKey: 1230,
      season: 2024,
      round: 2,
      name: "Saudi Arabian Grand Prix",
      dateStart: at("2024-03-07T00:00:00Z"),
    },
  ]);
  await db.insert(schema.sessions).values([
    {
      sessionKey: RACE,
      meetingKey: 1229,
      kind: "race",
      name: "Race",
      startsAt: new Date(RACE_START),
      endsAt: at("2024-03-02T17:00:00Z"),
    },
    {
      sessionKey: NEXT,
      meetingKey: 1230,
      kind: "race",
      name: "Race",
      startsAt: at("2024-03-09T17:00:00Z"),
      endsAt: at("2024-03-09T19:00:00Z"),
    },
  ]);
  await db.insert(schema.sessionEntries).values([
    { sessionKey: RACE, driverNumber: 1, driverId: "max_verstappen", teamId: "red_bull" },
    { sessionKey: RACE, driverNumber: 16, driverId: "leclerc", teamId: "ferrari" },
  ]);
  const lap = (driverId: string, lapNumber: number, offset: number) => ({
    sessionKey: RACE,
    driverId,
    lapNumber,
    lapMs: 2_000,
    s1Ms: 700,
    s2Ms: 700,
    s3Ms: 600,
    startedAt: new Date(RACE_START + offset),
  });
  await db
    .insert(schema.laps)
    .values([
      lap("max_verstappen", 1, 0),
      lap("max_verstappen", 2, 2_000),
      lap("leclerc", 1, 100),
      lap("leclerc", 2, 2_100),
    ]);
  await db.insert(schema.timingSamples).values([
    {
      sessionKey: RACE,
      at: new Date(RACE_START + 500),
      driverId: "leclerc",
      position: 2,
      gapToLeaderMs: 100,
    },
    {
      sessionKey: RACE,
      at: new Date(RACE_START + 2_500),
      driverId: "leclerc",
      position: 1,
      gapToLeaderMs: 0,
    },
  ]);
  await db.insert(schema.results).values([
    { sessionKey: RACE, driverId: "max_verstappen", position: 2, status: "Retired" },
    { sessionKey: RACE, driverId: "leclerc", position: 1, status: "Finished" },
  ]);
});
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await testDb?.stop();
});

/** Collects published batches as the API would see them. */
async function listen() {
  const batches: LiveBatch[] = [];
  const { sql, db } = testDb;
  const subscription = await sql.listen(LIVE_CHANNEL, (payload) => {
    const message = JSON.parse(payload) as { seq: number; stored?: true };
    if (!message.stored) {
      batches.push(LiveBatchDto.parse(message));
      return;
    }
    void db
      .select()
      .from(schema.liveBatches)
      .where(eq(schema.liveBatches.seq, message.seq))
      .then(([row]) => batches.push(LiveBatchDto.parse(row!.batch)));
  });
  const fold = () =>
    batches.toSorted((a, b) => a.seq - b.seq).reduce<LiveState | null>(liveReducer, null);
  return { batches, fold, unlisten: () => subscription.unlisten() };
}

describe("replay broadcast", () => {
  it("finds the latest race with laps", async () => {
    expect(await findLatestRace(testDb.db, at("2024-12-01T00:00:00Z"))).toBe(RACE);
    expect(await findLatestRace(testDb.db, at("2024-01-01T00:00:00Z"))).toBeNull();
  });

  it("plays the stored race by the wall clock, and starts over at the end", async () => {
    const { start, end } = await loadTimeline(testDb.db, RACE);
    const length = end - start;
    const heard = await listen();
    const publisher = createPublisher(testDb, log);
    const stop = new AbortController();
    // Joins 6.6 s in (1.6 s into the race) and jumps ahead whenever the test says so.
    let clock = length * 1_000 + 6_600;
    const running = runReplayBroadcast(
      { db: testDb.db, publisher, signal: stop.signal, now: () => clock, tickMs: 5 },
      RACE,
    );
    await vi.waitFor(() => expect(heard.fold()?.drivers["leclerc"]?.position).toBe(2));
    expect(heard.batches[0]?.events[0]?.type).toBe("reset");
    expect(heard.fold()).toMatchObject({
      mode: "replay",
      at: start + 6_600,
      lap: { current: 1, total: 2 },
    });

    clock += 1_500;
    await vi.waitFor(() => expect(heard.fold()?.drivers["leclerc"]?.position).toBe(1));
    clock += 5_000;
    await vi.waitFor(() => expect(heard.fold()?.drivers["max_verstappen"]?.retired).toBe(true));
    expect(heard.fold()?.best.lapMs).toBe(2_000);
    // Both ends agree on the state without it ever being sent whole again.
    expect(heard.fold()).toEqual(publisher.state);
    expect(heard.batches.filter((b) => b.events[0]?.type === "reset")).toHaveLength(1);

    // Meanwhile a sync has replaced a lap: the next time round shows it.
    const firstLap = and(eq(schema.laps.sessionKey, RACE), eq(schema.laps.lapNumber, 1));
    await testDb.db.update(schema.laps).set({ lapMs: 1_900 }).where(firstLap);
    clock = length * 1_001;
    await vi.waitFor(() => expect(heard.fold()?.at).toBe(start));
    expect(heard.fold()?.drivers["max_verstappen"]).toMatchObject({ retired: false, lap: null });
    clock += 7_500;
    await vi.waitFor(() => expect(heard.fold()?.best.lapMs).toBe(1_900));
    await testDb.db.update(schema.laps).set({ lapMs: 2_000 }).where(firstLap);
    stop.abort();
    await running;
    await heard.unlisten();
  });
});

describe("createPublisher", () => {
  const session: LiveState["session"] = {
    sessionKey: RACE,
    kind: "race",
    name: "Race",
    meeting: { meetingKey: 1229, season: 2024, round: 1, name: "Bahrain Grand Prix" },
  };
  const reset = async (publisher: Publisher) => {
    const { newLiveState } = await import("@slipstream/shared");
    await publisher.publish(1, [
      { type: "reset", state: newLiveState({ mode: "live", session, at: 1, drivers: [] }) },
    ]);
  };

  it("stores a batch too large to notify", async () => {
    const heard = await listen();
    const publisher = createPublisher(testDb, log);
    await reset(publisher);
    const message = {
      at: 2,
      lapNumber: 1,
      category: "Other",
      flag: null,
      scope: null,
      message: "x".repeat(9_000),
    };
    await publisher.publish(2, [{ type: "race-control", message }]);
    await vi.waitFor(() => expect(heard.fold()?.raceControl).toEqual([message]));
    await heard.unlisten();
  });

  it("sends the whole state after a batch was lost", async () => {
    const heard = await listen();
    let broken = false;
    const sql = Object.assign((...args: Parameters<typeof testDb.sql>) => testDb.sql(...args), {
      notify: (channel: string, payload: string) =>
        broken ? Promise.reject(new Error("gone")) : testDb.sql.notify(channel, payload),
    }) as unknown as typeof testDb.sql;
    const publisher = createPublisher({ db: testDb.db, sql }, log);
    await reset(publisher);
    broken = true;
    await publisher.publish(2, [{ type: "lap-count", current: 5, total: 57 }]);
    broken = false;
    await publisher.publish(3, [{ type: "track-status", status: "sc" }]);
    await vi.waitFor(() =>
      expect(heard.fold()).toMatchObject({ lap: { current: 5 }, trackStatus: "sc" }),
    );
    await heard.unlisten();
  });
});

describe("live session", () => {
  const feed = ws.link("wss://feed.test/signalr/connect");
  const topics = {
    DriverList: {
      "1": { RacingNumber: "1", LastName: "Verstappen", TeamName: "Red Bull Racing" },
      "16": { RacingNumber: "16", LastName: "Leclerc", TeamName: "Ferrari" },
      "77": { RacingNumber: "77", LastName: "Nobody", TeamName: "Ferrari" },
    },
    SessionInfo: { Key: NEXT },
    TimingData: {
      Lines: {
        "1": { Position: "1", GapToLeader: "LAP 1", NumberOfLaps: 0 },
        "16": { Position: "2", GapToLeader: "+0.500", NumberOfLaps: 0 },
      },
    },
    LapCount: { CurrentLap: 1, TotalLaps: 50 },
    RaceControlMessages: {
      Messages: [
        {
          Utc: "2024-03-09T17:00:01",
          Category: "Flag",
          Flag: "GREEN",
          Scope: "Track",
          Message: "GREEN LIGHT",
        },
      ],
    },
  };
  const negotiate = http.get(`${FEED}/negotiate`, () =>
    HttpResponse.json(
      { ConnectionToken: "t+/=" },
      { headers: { "Set-Cookie": "GCLB=abc; path=/" } },
    ),
  );
  const update = (topic: string, data: unknown, time: string) =>
    JSON.stringify({ C: "d-1", M: [{ H: "Streaming", M: "feed", A: [topic, data, time] }] });

  beforeEach(async () => {
    const { db } = testDb;
    for (const table of [
      schema.sessionEntries,
      schema.raceControl,
      schema.timingSamples,
      schema.laps,
    ]) {
      await db.delete(table).where(eq(table.sessionKey, NEXT));
    }
  });

  it("follows the feed, records it, and reconnects without repeating messages", async () => {
    const { db } = testDb;
    let connections = 0;
    let send: (text: string) => void = () => undefined;
    let drop: () => void = () => undefined;
    server.use(
      negotiate,
      feed.addEventListener("connection", ({ client }) => {
        connections++;
        expect(client.url.searchParams.get("connectionToken")).toBe("t+/=");
        send = (text) => client.send(text);
        drop = () => client.close();
        client.addEventListener("message", (event: MessageEvent) => {
          expect(JSON.parse(String(event.data))).toMatchObject({ H: "Streaming", M: "Subscribe" });
          client.send("{}");
          client.send(JSON.stringify({ R: topics, I: "1" }));
        });
      }),
    );
    const heard = await listen();
    const publisher = createPublisher(testDb, log);
    const stop = new AbortController();
    const running = runLiveSession(
      { db, publisher, url: FEED, signal: stop.signal, log, backoffMs: 5 },
      NEXT,
    );
    await vi.waitFor(() =>
      expect(heard.fold()).toMatchObject({ mode: "live", lap: { current: 1 } }),
    );
    expect(Object.keys(heard.fold()!.drivers).sort()).toEqual(["leclerc", "max_verstappen"]);

    send(
      update(
        "TimingData",
        {
          Lines: {
            "16": {
              Position: "1",
              GapToLeader: "LAP 2",
              NumberOfLaps: 1,
              LastLapTime: { Value: "1:33.000" },
            },
          },
        },
        "2024-03-09T17:02:00Z",
      ),
    );
    await vi.waitFor(() => expect(heard.fold()?.drivers["leclerc"]?.position).toBe(1));
    await vi.waitFor(async () => {
      const rows = await db.select().from(schema.laps).where(eq(schema.laps.sessionKey, NEXT));
      expect(rows).toMatchObject([
        { driverId: "leclerc", lapNumber: 1, lapMs: 93_000, startedAt: at("2024-03-09T17:00:27Z") },
      ]);
    });

    drop();
    await vi.waitFor(() => expect(connections).toBe(2));
    await vi.waitFor(() => expect(heard.fold()?.drivers["leclerc"]?.position).toBe(2));
    stop.abort();
    expect(await running).toBe("stopped");

    const messages = await db
      .select()
      .from(schema.raceControl)
      .where(eq(schema.raceControl.sessionKey, NEXT));
    expect(messages.map((m) => m.message)).toEqual(["GREEN LIGHT"]);
    const samples = await db
      .select()
      .from(schema.timingSamples)
      .where(eq(schema.timingSamples.sessionKey, NEXT));
    expect(samples).toMatchObject([{ driverId: "leclerc", position: 1, gapToLeaderMs: 0 }]);
    expect(
      await db
        .select()
        .from(schema.sessionEntries)
        .where(eq(schema.sessionEntries.sessionKey, NEXT)),
    ).toHaveLength(2);
    await heard.unlisten();
  });

  it("gives up when the feed refuses", async () => {
    server.use(http.get(`${FEED}/negotiate`, () => new HttpResponse(null, { status: 401 })));
    const outcome = await runLiveSession(
      {
        db: testDb.db,
        publisher: createPublisher(testDb, log),
        url: FEED,
        signal: new AbortController().signal,
        log,
        backoffMs: 1,
      },
      NEXT,
    );
    expect(outcome).toBe("failed");
  });

  it("refuses a feed that is on another session", async () => {
    server.use(
      negotiate,
      feed.addEventListener("connection", ({ client }) => {
        client.addEventListener("message", () =>
          client.send(JSON.stringify({ R: { ...topics, SessionInfo: { Key: 1 } } })),
        );
      }),
    );
    const publisher = createPublisher(testDb, log);
    const outcome = await runLiveSession(
      {
        db: testDb.db,
        publisher,
        url: FEED,
        signal: new AbortController().signal,
        log,
        backoffMs: 1,
      },
      NEXT,
    );
    expect(outcome).toBe("failed");
    expect(publisher.state).toBeNull();
  });
});

describe("createRecorder", () => {
  const SESSION = NEXT;
  const entries = [
    { driverNumber: 1, id: "max_verstappen", code: "VER", team: "red_bull" },
    { driverNumber: 16, id: "leclerc", code: "LEC", team: "ferrari" },
  ].map(({ driverNumber, id, code, team }) => ({
    driverNumber,
    driver: { id, code, firstName: "", lastName: id, headshotUrl: null },
    team: { id: team, name: team, colour: null },
  }));
  const T = at("2024-03-09T17:10:00Z").getTime();
  const base = newLiveState({
    mode: "live",
    session: {
      sessionKey: SESSION,
      kind: "race",
      name: "Race",
      meeting: { meetingKey: 1230, season: 2024, round: 2, name: "Saudi Arabian Grand Prix" },
    },
    at: T,
    drivers: entries.map((e) => newLiveDriver(e.driverNumber, e.driver, e.team)),
  });
  beforeEach(async () => {
    await testDb.db.delete(schema.laps).where(eq(schema.laps.sessionKey, SESSION));
    await testDb.db.delete(schema.raceControl).where(eq(schema.raceControl.sessionKey, SESSION));
  });

  it("files a lap under its number wherever the counter falls in the batch", async () => {
    const record = await createRecorder(testDb.db, SESSION, entries);
    const count = (driverId: string, lap: number, when: number): LiveEvent => ({
      type: "timing",
      driverId,
      lap,
      lapStartedAt: when,
    });
    const lap = (driverId: string): LiveEvent => ({ type: "lap", driverId, lapMs: 90_000 });
    // Both finish lap 5. One counter arrives just before the end of the batch, the other later.
    const events = [
      count("leclerc", 5, T - 89_900),
      lap("max_verstappen"),
      count("max_verstappen", 6, T),
      lap("leclerc"),
    ];
    const state = liveReducer(base, { at: T + 120, events })!;
    await record(events, state);
    const rows = await testDb.db
      .select()
      .from(schema.laps)
      .where(eq(schema.laps.sessionKey, SESSION));
    expect(rows.map((r) => r.lapNumber)).toEqual([5, 5]);
  });

  it("keeps two messages from the same second, and repeats neither", async () => {
    const flag = (sector: number): LiveEvent => ({
      type: "race-control",
      message: {
        at: T,
        lapNumber: 5,
        category: "Flag",
        flag: "YELLOW",
        scope: "Sector",
        message: `YELLOW IN TRACK SECTOR ${sector}`,
      },
    });
    const first = await createRecorder(testDb.db, SESSION, entries);
    await first([flag(3)], base);
    await first([flag(4)], base);
    const reconnected = await createRecorder(testDb.db, SESSION, entries);
    await reconnected([flag(3), flag(4)], base);
    const rows = await testDb.db
      .select()
      .from(schema.raceControl)
      .where(eq(schema.raceControl.sessionKey, SESSION));
    expect(rows).toHaveLength(2);
  });
});

describe("resolveLiveEntries", () => {
  it("knows the field in the first weekend of a season, and who has moved", async () => {
    const entries = await resolveLiveEntries(
      testDb.db,
      2025,
      {
        "3": { RacingNumber: "3", LastName: "Verstappen", TeamName: "Red Bull Racing" },
        "16": { RacingNumber: "16", LastName: "Leclerc", TeamName: "Red Bull" },
      },
      log,
    );
    expect(entries.map((e) => [e.driverNumber, e.driver.id, e.team?.id])).toEqual([
      [3, "max_verstappen", "red_bull"],
      [16, "leclerc", "red_bull"],
    ]);
  });
});

describe("startLive", () => {
  it("knows the live window", async () => {
    const find = (iso: string) => findLiveSession(testDb.db, at(iso));
    expect(await find("2024-03-09T16:44:59Z")).toBeNull();
    expect(await find("2024-03-09T16:45:00Z")).toBe(NEXT);
    expect(await find("2024-03-09T19:30:00Z")).toBe(NEXT);
    expect(await find("2024-03-09T19:30:01Z")).toBeNull();
  });

  it("broadcasts a replay, answers a new API, and falls back when the feed is down", async () => {
    server.use(http.get(`${FEED}/negotiate`, () => new HttpResponse(null, { status: 503 })));
    let clock = at("2024-03-05T00:00:00Z");
    const heard = await listen();
    const onReplay = vi.fn();
    const live = await startLive({
      ...testDb,
      feedUrl: FEED,
      log,
      now: () => clock,
      checkMs: 5,
      backoffMs: 1,
      onReplay,
    });
    await vi.waitFor(() => expect(heard.fold()?.session.sessionKey).toBe(RACE));
    expect(onReplay).toHaveBeenCalledWith(RACE);

    const resets = () => heard.batches.filter((b) => b.events[0]?.type === "reset").length;
    const before = resets();
    await testDb.sql.notify(LIVE_HELLO_CHANNEL, "");
    await vi.waitFor(() => expect(resets()).toBeGreaterThan(before));

    clock = at("2024-03-09T17:10:00Z");
    await vi.waitFor(() => expect(onReplay).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(heard.fold()?.mode).toBe("replay");
    await live.stop();
    await heard.unlisten();
  });
});
