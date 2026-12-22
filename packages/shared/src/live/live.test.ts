import { describe, expect, it } from "vitest";
import {
  LiveBatchDto,
  buildTimeline,
  createTrackStatus,
  estimateLapFraction,
  firstAfter,
  liveReducer,
  newLiveDriver,
  newLiveState,
  towerOrder,
  tyreAge,
  type LiveEvent,
  type LiveState,
  type TimelineInput,
} from "../index.js";

const ref = (id: string, code: string) => ({
  id,
  code,
  firstName: code,
  lastName: id,
  headshotUrl: null,
});
const meeting = { meetingKey: 1, season: 2024, round: 1, name: "Bahrain Grand Prix" };
const session = { sessionKey: 9, kind: "race" as const, name: "Race", meeting };
const T0 = Date.parse("2024-03-02T15:00:00Z");

const start = (): LiveState =>
  newLiveState({
    mode: "live",
    session,
    at: T0,
    drivers: [
      newLiveDriver(1, ref("ver", "VER"), null),
      newLiveDriver(16, ref("lec", "LEC"), null),
    ],
  });
const apply = (state: LiveState | null, events: LiveEvent[], at = T0) =>
  liveReducer(state, { at, events })!;

describe("liveReducer", () => {
  it("ignores everything before the first reset", () => {
    const events: LiveEvent[] = [{ type: "timing", driverId: "ver", position: 1 }];
    expect(liveReducer(null, { at: T0, events })).toBeNull();
    const state = apply(null, [{ type: "reset", state: start() }, ...events]);
    expect(state.drivers["ver"]?.position).toBe(1);
  });

  it("overwrites only the fields a timing event carries, and ignores unknown drivers", () => {
    const a = apply(start(), [
      { type: "timing", driverId: "ver", position: 1, gapToLeaderMs: 0 },
      { type: "timing", driverId: "nobody", position: 3 },
    ]);
    const b = apply(a, [{ type: "timing", driverId: "ver", gapToLeaderMs: 1200 }]);
    expect(b.drivers["ver"]).toMatchObject({ position: 1, gapToLeaderMs: 1200 });
    expect(b.drivers["nobody"]).toBeUndefined();
  });

  it("is pure, and keeps the identity of untouched drivers", () => {
    const before = start();
    const frozen = structuredClone(before);
    const after = apply(before, [
      { type: "sector", driverId: "ver", sector: 0, ms: 30_000, at: T0 },
      { type: "lap", driverId: "ver", lapMs: 90_000 },
      { type: "lap-count", current: 2, total: 57 },
    ]);
    expect(before).toEqual(frozen);
    expect(after.drivers["lec"]).toBe(before.drivers["lec"]);
    expect(after.drivers["ver"]).not.toBe(before.drivers["ver"]);
    expect(after.lap).toEqual({ current: 2, total: 57 });
  });

  it("does not write into the state a reset carried", () => {
    const fresh = start();
    const frozen = structuredClone(fresh);
    apply(null, [
      { type: "reset", state: fresh },
      { type: "timing", driverId: "ver", position: 5 },
    ]);
    expect(fresh).toEqual(frozen);
  });

  it("rates sectors against the session's and the driver's best", () => {
    const sector = (driverId: string, i: number, ms: number): LiveEvent => ({
      type: "sector",
      driverId,
      sector: i,
      ms,
      at: T0,
    });
    let s = apply(start(), [sector("ver", 0, 30_000), sector("lec", 0, 31_000)]);
    expect(s.drivers["ver"]?.sectors[0]?.status).toBe("session");
    expect(s.drivers["lec"]?.sectors[0]?.status).toBe("personal");
    s = apply(s, [sector("ver", 1, 40_000), sector("ver", 2, 25_000), sector("lec", 0, 32_000)]);
    expect(s.drivers["lec"]?.sectors[0]).toEqual({ ms: 32_000, status: "slower" });
    // Sector 1 of the next lap clears the lap before.
    s = apply(s, [sector("ver", 0, 30_500)]);
    expect(s.drivers["ver"]?.sectors).toEqual([{ ms: 30_500, status: "slower" }, null, null]);
    expect(s.best.sectors).toEqual([30_000, 40_000, 25_000]);
  });

  it("tracks the fastest lap and who set it", () => {
    const lap = (driverId: string, lapMs: number): LiveEvent => ({ type: "lap", driverId, lapMs });
    const s = apply(start(), [lap("ver", 92_000), lap("lec", 91_000), lap("lec", 93_000)]);
    expect(s.best).toMatchObject({ lapMs: 91_000, driverId: "lec" });
    expect(s.drivers["lec"]).toMatchObject({ lastLapMs: 93_000, bestLapMs: 91_000 });
  });

  it("orders the tower by position, with retirements last", () => {
    const s = apply(start(), [
      { type: "timing", driverId: "ver", position: 1, retired: true },
      { type: "timing", driverId: "lec", position: 2 },
    ]);
    expect(towerOrder(s).map((d) => d.driver.code)).toEqual(["LEC", "VER"]);
  });

  it("counts tyre age from the laps done before fitting", () => {
    const s = apply(start(), [
      { type: "stint", driverId: "ver", number: 2, compound: "HARD", lapStart: 18, ageAtStart: 3 },
      { type: "timing", driverId: "ver", lap: 20 },
    ]);
    expect(tyreAge(s.drivers["ver"]!)).toBe(5);
    expect(tyreAge(s.drivers["lec"]!)).toBeNull();
  });
});

describe("createTrackStatus", () => {
  const flag = (flag: string, scope = "Track", message = "") => ({
    category: "Flag",
    flag,
    scope,
    message,
  });
  const car = (message: string) => ({ category: "SafetyCar", flag: null, scope: null, message });

  it("follows flags and safety cars", () => {
    const next = createTrackStatus();
    expect(next(flag("GREEN"))).toBe("clear");
    expect(next(car("SAFETY CAR DEPLOYED"))).toBe("sc");
    expect(next(car("SAFETY CAR IN THIS LAP"))).toBe("sc");
    expect(next(flag("CLEAR"))).toBe("clear");
    expect(next(car("VIRTUAL SAFETY CAR DEPLOYED"))).toBe("vsc");
    expect(next(car("VSC ENDING"))).toBe("vsc");
    expect(next(flag("GREEN"))).toBe("clear");
    expect(next(flag("RED"))).toBe("red");
    expect(next(flag("CHEQUERED"))).toBe("finished");
  });

  it("stays yellow until every sector is clear", () => {
    const next = createTrackStatus();
    expect(next(flag("YELLOW", "Sector", "YELLOW IN TRACK SECTOR 7"))).toBe("yellow");
    expect(next(flag("DOUBLE YELLOW", "Sector", "DOUBLE YELLOW IN TRACK SECTOR 8"))).toBe("yellow");
    expect(next(flag("CLEAR", "Sector", "CLEAR IN TRACK SECTOR 7"))).toBe("yellow");
    expect(next(flag("CLEAR", "Sector", "CLEAR IN TRACK SECTOR 8"))).toBe("clear");
  });
});

const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const lap = (driverId: string, n: number, startMs: number | null, lapMs: number | null) => ({
  driverId,
  lapNumber: n,
  lapMs,
  s1Ms: 30_000,
  s2Ms: 40_000,
  s3Ms: lapMs === null ? null : lapMs - 70_000,
  startedAt: startMs === null ? null : iso(startMs),
});
const input = (over: Partial<TimelineInput> = {}): TimelineInput => ({
  mode: "replay",
  session: { ...session, startsAt: iso(0), endsAt: iso(7_200_000) },
  entries: [
    { driverNumber: 1, driver: ref("ver", "VER"), team: null },
    { driverNumber: 16, driver: ref("lec", "LEC"), team: null },
  ],
  laps: [
    lap("ver", 1, 180_000, 95_000),
    lap("ver", 2, null, 91_000),
    lap("lec", 1, 181_000, 96_000),
    lap("lec", 2, 277_000, null),
  ],
  stints: [
    { driverId: "ver", stintNumber: 1, compound: "SOFT", lapStart: 1, tyreAgeAtStart: 0 },
    { driverId: "ver", stintNumber: 2, compound: "HARD", lapStart: 2, tyreAgeAtStart: 0 },
  ],
  pitStops: [{ driverId: "ver", durationMs: 22_000, at: iso(290_000) }],
  raceControl: [
    {
      at: iso(200_000),
      lapNumber: 1,
      category: "SafetyCar",
      flag: null,
      scope: null,
      message: "SAFETY CAR DEPLOYED",
    },
  ],
  weather: [],
  retired: ["lec"],
  ...over,
});
const play = (timeline: ReturnType<typeof buildTimeline>, until: number) => {
  const events = timeline.events.slice(0, firstAfter(timeline.events, T0 + until));
  return apply(
    timeline.initial,
    events.map((e) => e.event),
    T0 + until,
  );
};

describe("buildTimeline", () => {
  it("plays laps, sectors, tyres, stops and flags in order", () => {
    const timeline = buildTimeline(input());
    expect(timeline.start).toBe(T0 + 175_000);
    expect(timeline.laps).toEqual([
      { lap: 1, at: T0 + 180_000 },
      { lap: 2, at: T0 + 275_000 },
    ]);
    expect(timeline.statuses).toEqual([{ status: "sc", at: T0 + 200_000 }]);

    const midLap = play(timeline, 255_000);
    expect(midLap.trackStatus).toBe("sc");
    expect(midLap.lap).toEqual({ current: 1, total: 2 });
    expect(midLap.drivers["ver"]).toMatchObject({ lap: 1, lastLapMs: null });
    expect(midLap.drivers["ver"]?.stint?.compound).toBe("SOFT");

    // Lap 2 has no start of its own, so it begins where lap 1 ended.
    const inPit = play(timeline, 275_000);
    expect(inPit.drivers["ver"]).toMatchObject({ lap: 2, lastLapMs: 95_000, inPit: true });
    expect(inPit.drivers["ver"]?.stint?.compound).toBe("HARD");
    expect(play(timeline, 290_000).drivers["ver"]?.inPit).toBe(false);
  });

  it("retires a driver after the lap they did not finish", () => {
    const timeline = buildTimeline(input());
    expect(play(timeline, 390_000).drivers["lec"]?.retired).toBe(false);
    expect(play(timeline, 397_000).drivers["lec"]?.retired).toBe(true);
  });

  it("falls back to the scheduled times without laps", () => {
    const timeline = buildTimeline(input({ laps: [], stints: [], pitStops: [] }));
    expect(timeline.start).toBe(T0 - 5_000);
    expect(timeline.end).toBe(T0 + 7_200_000);
  });

  it("produces batches the wire schema accepts", () => {
    const { initial, events } = buildTimeline(input());
    const batch = {
      seq: 1,
      at: T0,
      events: [{ type: "reset", state: initial }, ...events.map((e) => e.event)],
    };
    expect(LiveBatchDto.parse(batch)).toEqual(batch);
  });
});

describe("estimateLapFraction", () => {
  const at = (offset: number) => T0 + offset;
  const running = apply(start(), [
    { type: "sector", driverId: "ver", sector: 0, ms: 30_000, at: at(-60_000) },
    { type: "sector", driverId: "ver", sector: 1, ms: 40_000, at: at(-20_000) },
    { type: "sector", driverId: "ver", sector: 2, ms: 30_000, at: at(0) },
    { type: "timing", driverId: "ver", position: 1, lap: 2, lapStartedAt: at(0) },
    { type: "timing", driverId: "lec", position: 2, gapToLeaderMs: 10_000 },
  ]);
  const ver = (s: LiveState) => s.drivers["ver"]!;

  it("moves at the reference pace from the start line", () => {
    expect(estimateLapFraction(ver(running), running, at(15_000))).toBeCloseTo(0.15, 5);
  });

  it("waits at a line until the crossing is reported, then carries on from it", () => {
    expect(estimateLapFraction(ver(running), running, at(45_000))).toBeCloseTo(0.3, 2);
    const crossed = apply(running, [
      { type: "sector", driverId: "ver", sector: 0, ms: 45_000, at: at(45_000) },
    ]);
    expect(estimateLapFraction(ver(crossed), crossed, at(55_000))).toBeCloseTo(0.4, 5);
  });

  it("places a car without its own timing by its gap, wrapping past the line", () => {
    const lec = running.drivers["lec"]!;
    expect(estimateLapFraction(lec, running, at(15_000))).toBeCloseTo(0.05, 5);
    expect(estimateLapFraction(lec, running, at(5_000))).toBeCloseTo(0.95, 5);
  });

  it("gives nothing for retired cars or when there is nothing to go on", () => {
    const lec = running.drivers["lec"]!;
    expect(estimateLapFraction({ ...lec, retired: true }, running, at(0))).toBeNull();
    expect(estimateLapFraction({ ...lec, gapToLeaderMs: null }, running, at(0))).toBeNull();
  });
});
