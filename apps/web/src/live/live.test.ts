import {
  buildTimeline,
  liveReducer,
  newLiveDriver,
  newLiveState,
  type Lap,
  type LiveState,
  type LocationChunk,
  type TimingSample,
} from "@slipstream/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WINDOW_MS } from "../lib/api";
import { gapsByLap, stintBars } from "./analysis";
import { LiveClock, PlaybackClock } from "./clock";
import { createEstimatedSource, createGpsSource, readCar } from "./positions";
import { ReplayEngine } from "./replayEngine";
import { createDashboardStore } from "./store";
import { followStream, type StreamStatus } from "./useLiveStream";

const T0 = 1_000 * WINDOW_MS;
const iso = (at: number) => new Date(at).toISOString();
const driver = (id: string) => ({
  id,
  code: id.slice(0, 3).toUpperCase(),
  firstName: "",
  lastName: id,
  headshotUrl: null,
});
const session: LiveState["session"] = {
  sessionKey: 1,
  kind: "race",
  name: "Race",
  meeting: { meetingKey: 1, season: 2024, round: 1, name: "Bahrain Grand Prix" },
};
const state = (at = T0) =>
  newLiveState({
    mode: "replay",
    session,
    at,
    drivers: [newLiveDriver(1, driver("ver"), null), newLiveDriver(16, driver("lec"), null)],
  });

describe("PlaybackClock", () => {
  let wall = 0;
  const make = () => new PlaybackClock(1_000, 11_000, () => wall);
  beforeEach(() => {
    wall = 0;
  });

  it("runs at the chosen speed, keeping its place when the speed changes", () => {
    const clock = make();
    wall = 500;
    expect(clock.now()).toBe(1_000);
    clock.play();
    wall = 1_500;
    expect(clock.now()).toBe(2_000);
    clock.setSpeed(5);
    expect(clock.now()).toBe(2_000);
    wall = 2_000;
    expect(clock.now()).toBe(4_500);
    clock.pause();
    wall = 9_000;
    expect(clock.now()).toBe(4_500);
  });

  it("stands still while buffering and then carries on", () => {
    const clock = make();
    clock.play();
    wall = 1_000;
    clock.setBuffering(true);
    wall = 5_000;
    expect(clock.now()).toBe(2_000);
    expect(clock.status()).toEqual({ playing: true, speed: 1, buffering: true });
    clock.setBuffering(false);
    wall = 5_500;
    expect(clock.now()).toBe(2_500);
  });

  it("stays within the session, and plays again from the start", () => {
    const clock = make();
    clock.seek(0);
    expect(clock.now()).toBe(1_000);
    clock.play();
    wall = 60_000;
    expect(clock.now()).toBe(11_000);
    clock.pause();
    clock.play();
    expect(clock.now()).toBe(1_000);
  });
});

describe("LiveClock", () => {
  it("runs between batches, trusts the promptest and does not run on for ever", () => {
    let wall = 0;
    const clock = new LiveClock(() => wall);
    expect(clock.now()).toBe(0);
    clock.sync(50_000);
    wall = 1_000;
    expect(clock.now()).toBe(51_000);
    clock.sync(50_600); // 400 ms late: barely moves it
    expect(clock.now()).toBeCloseTo(50_992);
    clock.sync(51_200);
    expect(clock.now()).toBe(51_200);
    clock.sync(10_000); // the broadcast started over
    expect(clock.now()).toBe(10_000);
    wall = 100_000;
    expect(clock.now()).toBe(25_000);
  });
});

describe("ReplayEngine", () => {
  const sample = (at: number, driverId: string, position: number): TimingSample => ({
    at: iso(at),
    driverId,
    position,
    gapToLeaderMs: position === 1 ? 0 : 1_500,
    gapToLeaderLaps: null,
    intervalMs: null,
    intervalLaps: null,
  });
  const lap = (driverId: string, lapNumber: number, at: number): Lap => ({
    driverId,
    lapNumber,
    lapMs: 90_000,
    s1Ms: 30_000,
    s2Ms: 30_000,
    s3Ms: 30_000,
    pitOut: false,
    startedAt: iso(at),
  });
  const timeline = buildTimeline({
    mode: "replay",
    session: { ...session, startsAt: iso(T0), endsAt: iso(T0 + 2 * WINDOW_MS) },
    entries: [
      { driverNumber: 1, driver: driver("ver"), team: null },
      { driverNumber: 16, driver: driver("lec"), team: null },
    ],
    laps: [0, 1, 2, 3, 4, 5].flatMap((i) => [
      lap("ver", i + 1, T0 + 10_000 + i * 90_000),
      lap("lec", i + 1, T0 + 11_000 + i * 90_000),
    ]),
    stints: [],
    pitStops: [],
    raceControl: [],
    weather: [],
    retired: [],
  });
  const windows = [
    {
      initial: [sample(T0 - 9_000, "ver", 1), sample(T0 - 9_000, "lec", 2)],
      samples: [sample(T0 + 100_000, "lec", 1), sample(T0 + 100_000, "ver", 2)],
    },
    {
      initial: [sample(T0 + 100_000, "lec", 1), sample(T0 + 100_000, "ver", 2)],
      samples: [sample(T0 + WINDOW_MS + 5_000, "ver", 1), sample(T0 + WINDOW_MS + 5_000, "lec", 2)],
    },
  ];
  const engine = () => {
    const e = new ReplayEngine(timeline);
    windows.forEach((w, i) => e.load(1_000 + i, w));
    return e;
  };

  it("gives the same state by playing, seeking and going back", () => {
    const played = engine();
    const times = Array.from({ length: 60 }, (_, i) => T0 + 10_000 + i * 9_000);
    const states = times.map((at) => played.stateAt(at));
    times.forEach((at, i) => expect(engine().stateAt(at)).toEqual(states[i]));
    times.toReversed().forEach((at) => {
      expect(played.stateAt(at)).toEqual(engine().stateAt(at));
    });
    expect(states[0]!.drivers["ver"]?.position).toBe(1);
    expect(states[20]!.drivers["ver"]?.position).toBe(2);
    expect(states.at(-1)!.drivers["ver"]).toMatchObject({ position: 1, lap: 6 });
  });

  it("does not skip samples when a window in between is missing", () => {
    const e = new ReplayEngine(timeline);
    e.load(1_000, windows[0]!);
    e.stateAt(T0 + 20_000);
    e.load(1_002, { initial: windows[1]!.samples, samples: [] });
    expect(e.has(1_001)).toBe(false);
    expect(e.stateAt(T0 + 2 * WINDOW_MS).drivers["ver"]?.position).toBe(1);
  });
});

describe("positions", () => {
  const outline: Array<[number, number]> = [
    [0, 0],
    [1000, 0],
    [1000, 1000],
    [0, 1000],
    [0, 0],
  ];
  const events = (lapStartedAt: number) =>
    liveReducer(state(), {
      at: T0,
      events: [
        { type: "sector", driverId: "ver", sector: 0, ms: 25_000, at: T0 - 50_000 },
        { type: "sector", driverId: "ver", sector: 1, ms: 25_000, at: T0 - 25_000 },
        { type: "sector", driverId: "ver", sector: 2, ms: 50_000, at: T0 },
        { type: "timing", driverId: "ver", lapStartedAt },
      ],
    })!;

  it("estimates from the start line, in the racing direction", () => {
    const live = events(T0);
    const at = (start: { fraction: number; reversed: boolean } | null, now: number) =>
      createEstimatedSource(outline, start, () => 0).at(live.drivers["ver"]!, live, now);
    expect(at(null, T0 + 12_500)).toEqual([500, 0]);
    expect(at({ fraction: 0.25, reversed: false }, T0 + 12_500)).toEqual([1000, 500]);
    expect(at({ fraction: 0.25, reversed: true }, T0 + 12_500)).toEqual([500, 0]);
    expect(at(null, T0 + 5 * 60_000)).toBeNull();
  });

  it("eases small corrections in and jumps large ones", () => {
    let wall = 0;
    const source = createEstimatedSource(outline, null, () => wall);
    const live = events(T0);
    const ver = live.drivers["ver"]!;
    source.at(ver, live, T0 + 5_000); // 0.05 of a lap
    wall = 250;
    const [x] = source.at(ver, live, T0 + 10_000)!; // 0.10
    expect(x).toBeGreaterThan(200);
    expect(x).toBeLessThan(400);
    const crossed = { ...ver, crossing: { sector: 1, at: T0 + 11_000 } };
    expect(source.at(crossed, live, T0 + 11_000)).toEqual([1000, 1000]);
  });

  const chunk = (driverId: string, t0: number, dt: number[], xs: number[]): LocationChunk => ({
    driverId,
    t0: iso(t0),
    dt,
    xs,
    ys: xs.map(() => 0),
  });

  it("interpolates GPS, across chunks but not across long gaps", () => {
    const source = createGpsSource(
      new Map([
        [
          1_000,
          [
            chunk("ver", T0, [0, 1_000], [0, 100]),
            chunk("ver", T0 + 2_000, [0, 30_000], [300, 900]),
          ],
        ],
      ]),
      { matrix: [2, 0, 5, 0, 2, 0] },
    );
    const live = state();
    const x = (id: string, now: number) => source.at(live.drivers[id]!, live, now)?.[0] ?? null;
    expect(x("ver", T0 + 500)).toBe(105);
    expect(x("ver", T0 + 1_500)).toBe(405);
    expect(x("ver", T0 + 4_000)).toBe(605);
    expect(x("ver", T0 + 20_000)).toBeNull();
    expect(x("ver", T0 - 1)).toBeNull();
    expect(x("lec", T0 + 500)).toBeNull();
    expect(x("ver", T0 + WINDOW_MS)).toBeNull();
  });

  it("reads the latest car sample", () => {
    const car = {
      driverId: "ver",
      dt: [0, 300],
      speed: [300, 310],
      throttle: [100, 104],
      brake: [0, 0],
      gear: [8, 8],
      rpm: [11_000, 11_100],
      drs: [8, 12],
    };
    const chunks = [
      { ...car, t0: iso(T0) },
      { ...car, t0: iso(T0 + 60_000), speed: [90, 80] },
    ];
    expect(readCar(chunks, T0 + 299)).toMatchObject({ speed: 300, drsOpen: false });
    expect(readCar(chunks, T0 + 300)).toMatchObject({ speed: 310, throttle: 100, drsOpen: true });
    expect(readCar(chunks, T0 + 60_000)?.speed).toBe(90);
    expect(readCar(chunks, T0 + 20_000)).toBeNull();
    expect(readCar([], T0)).toBeNull();
  });
});

describe("analysis", () => {
  const lap = (driverId: string, lapNumber: number, at: number, lapMs: number | null): Lap => ({
    driverId,
    lapNumber,
    lapMs,
    s1Ms: null,
    s2Ms: null,
    s3Ms: null,
    pitOut: false,
    startedAt: iso(at),
  });

  it("measures gaps at the end of each lap, without giving away the future", () => {
    const laps = [
      lap("ver", 1, 0, 1_000),
      lap("ver", 2, 1_000, 1_000),
      lap("lec", 1, 0, 1_300),
      lap("lec", 2, 1_300, 600),
      lap("lec", 3, 1_900, null),
    ];
    expect(gapsByLap(laps, 5_000)).toEqual(
      new Map([
        [
          "ver",
          [
            { x: 1, y: 0 },
            { x: 2, y: 100 },
          ],
        ],
        [
          "lec",
          [
            { x: 1, y: 300 },
            { x: 2, y: 0 },
          ],
        ],
      ]),
    );
    expect(gapsByLap(laps, 1_100)).toEqual(new Map([["ver", [{ x: 1, y: 0 }]]]));
  });

  it("cuts stints at the lap the driver is on", () => {
    const live = liveReducer(state(), {
      at: T0,
      events: [{ type: "timing", driverId: "ver", lap: 12 }],
    })!;
    const stint = (stintNumber: number, lapStart: number, lapEnd: number) => ({
      driverId: "ver",
      stintNumber,
      compound: "SOFT",
      lapStart,
      lapEnd,
      tyreAgeAtStart: 0,
    });
    const bars = stintBars([stint(3, 20, 30), stint(2, 11, 19), stint(1, 1, 10)], live);
    expect(bars.get("ver")?.map((b) => [b.from, b.to])).toEqual([
      [1, 10],
      [11, 12],
    ]);
    expect(bars.has("lec")).toBe(false);
  });
});

describe("followStream", () => {
  class FakeEventSource extends EventTarget {
    static readonly CLOSED = 2;
    static all: FakeEventSource[] = [];
    readyState = 1;
    constructor(readonly url: string) {
      super();
      FakeEventSource.all.push(this);
    }
    close() {
      this.readyState = 2;
    }
    send(type: string, data: unknown) {
      this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
    }
  }
  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.all = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("applies snapshots and deltas, and reconnects when the browser gives up", () => {
    const store = createDashboardStore();
    const statuses: StreamStatus[] = [];
    const stop = followStream(store, new LiveClock(() => 0), (s) => statuses.push(s));
    const [first] = FakeEventSource.all;
    first!.dispatchEvent(new Event("open"));
    first!.send("snapshot", { state: state() });
    first!.send("delta", {
      at: T0 + 500,
      events: [{ type: "timing", driverId: "ver", position: 1 }],
    });
    expect(store.getState().live).toMatchObject({
      at: T0 + 500,
      drivers: { ver: { position: 1 } },
    });

    first!.dispatchEvent(new Event("error")); // dropped: the browser reconnects by itself
    vi.advanceTimersByTime(10_000);
    expect(FakeEventSource.all).toHaveLength(1);
    first!.readyState = 2;
    first!.dispatchEvent(new Event("error"));
    vi.advanceTimersByTime(1_000);
    expect(FakeEventSource.all).toHaveLength(2);
    expect(statuses).toEqual(["open", "reconnecting", "reconnecting"]);

    stop();
    expect(FakeEventSource.all[1]!.readyState).toBe(2);
  });

  it("says so and connects again when an open stream goes silent", () => {
    const store = createDashboardStore();
    let status: StreamStatus = "connecting";
    const stop = followStream(store, new LiveClock(() => 0), (s) => (status = s));
    const latest = () => FakeEventSource.all.at(-1)!;
    latest().dispatchEvent(new Event("open"));
    // Nothing is on air: silence is fine.
    latest().send("snapshot", { state: null });
    vi.advanceTimersByTime(60_000);
    expect([status, FakeEventSource.all.length]).toEqual(["open", 1]);

    latest().send("snapshot", { state: state() });
    vi.advanceTimersByTime(19_000);
    latest().send("delta", { at: T0 + 19_000, events: [] });
    vi.advanceTimersByTime(19_000);
    expect(status).toBe("open");
    vi.advanceTimersByTime(1_000);
    expect([status, FakeEventSource.all.length]).toEqual(["reconnecting", 2]);
    expect(FakeEventSource.all[0]!.readyState).toBe(2);
    // The API still answers with what it last knew. Only news counts.
    latest().dispatchEvent(new Event("open"));
    latest().send("snapshot", { state: state() });
    expect(status).toBe("reconnecting");
    latest().send("delta", { at: T0 + 60_000, events: [] });
    expect(status).toBe("open");
    stop();
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(2);
  });
});
