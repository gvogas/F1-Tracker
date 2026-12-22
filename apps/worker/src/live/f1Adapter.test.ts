import { describe, expect, it } from "vitest";
import { liveReducer, type LiveState } from "@slipstream/shared";
import { createF1Adapter, mergeFeed, parseFeedGap } from "./f1Adapter.js";

const driver = (id: string, code: string) => ({
  id,
  code,
  firstName: code,
  lastName: id,
  headshotUrl: null,
});
const team = { id: "red_bull", name: "Red Bull", colour: "#3671c6" };
const entries = [
  { driverNumber: 1, driver: driver("max_verstappen", "VER"), team },
  { driverNumber: 16, driver: driver("leclerc", "LEC"), team: null },
];
const session: LiveState["session"] = {
  sessionKey: 9472,
  kind: "race",
  name: "Race",
  meeting: { meetingKey: 1229, season: 2024, round: 1, name: "Bahrain Grand Prix" },
};
const T0 = Date.parse("2024-03-02T15:30:00Z");

// The feed's shape on connecting, mid-race.
const topics = {
  TimingData: {
    Lines: {
      "1": {
        Position: "1",
        GapToLeader: "LAP 18",
        IntervalToPositionAhead: { Value: "LAP 18", Catching: false },
        NumberOfLaps: 17,
        InPit: false,
        Retired: false,
        Stopped: false,
        Sectors: [{ Value: "31.004" }, { Value: "42.111" }, { Value: "" }],
        BestLapTime: { Value: "1:35.500", Lap: 4 },
        LastLapTime: { Value: "1:36.250" },
      },
      "16": {
        Position: "2",
        GapToLeader: "+4.250",
        IntervalToPositionAhead: { Value: "+4.250" },
        NumberOfLaps: 17,
        Retired: false,
        Stopped: false,
      },
      "99": { Position: "3" },
    },
  },
  TimingAppData: {
    Lines: { "1": { Stints: [{ Compound: "SOFT", New: "false", TotalLaps: 20, StartLaps: 3 }] } },
  },
  RaceControlMessages: {
    Messages: [
      {
        Utc: "2024-03-02T15:03:42",
        Lap: 1,
        Category: "Flag",
        Flag: "GREEN",
        Scope: "Track",
        Message: "GREEN LIGHT",
      },
    ],
  },
  TrackStatus: { Status: "1", Message: "AllClear" },
  LapCount: { CurrentLap: 18, TotalLaps: 57 },
  WeatherData: {
    AirTemp: "18.6",
    TrackTemp: "24.1",
    Humidity: "46.0",
    Rainfall: "0",
    WindSpeed: "1.9",
    WindDirection: "160",
  },
};

function follow() {
  const adapter = createF1Adapter(session, entries);
  let state = liveReducer(null, { at: T0, events: adapter.start(topics, T0) })!;
  return {
    get state() {
      return state;
    },
    update(topic: string, data: unknown, at = T0 + 1_000) {
      const events = adapter.update(topic, data, at);
      state = liveReducer(state, { at, events })!;
      return events;
    },
  };
}
const line = (car: string, data: object) => ({ Lines: { [car]: data } });

describe("createF1Adapter", () => {
  it("builds the state on connecting", () => {
    const { state } = follow();
    expect(state).toMatchObject({
      mode: "live",
      lap: { current: 18, total: 57 },
      trackStatus: "clear",
      weather: {
        airC: 18.6,
        trackC: 24.1,
        humidity: 46,
        windMs: 1.9,
        windDir: 160,
        rainfall: false,
      },
      best: { lapMs: 95_500, driverId: "max_verstappen" },
    });
    expect(state.raceControl).toEqual([
      {
        at: Date.parse("2024-03-02T15:03:42Z"),
        lapNumber: 1,
        category: "Flag",
        flag: "GREEN",
        scope: "Track",
        message: "GREEN LIGHT",
      },
    ]);
    expect(state.drivers["max_verstappen"]).toMatchObject({
      position: 1,
      gapToLeaderMs: 0,
      intervalMs: 0,
      lap: 18,
      // Unknown until the next crossing, so nothing pretends to know.
      lapStartedAt: null,
      crossing: null,
      lastLapMs: 96_250,
      bestLapMs: 95_500,
      stint: { number: 1, compound: "SOFT", lapStart: 1, ageAtStart: 3 },
    });
    expect(state.drivers["leclerc"]).toMatchObject({ position: 2, gapToLeaderMs: 4_250 });
    expect(Object.keys(state.drivers)).toHaveLength(2);
  });

  it("follows positions, gaps, sectors and laps", () => {
    const feed = follow();
    feed.update("TimingData", line("16", { Position: "1", GapToLeader: "LAP 18" }));
    feed.update("TimingData", line("1", { Position: "2", GapToLeader: "1L" }));
    expect(feed.state.drivers["leclerc"]).toMatchObject({ position: 1, gapToLeaderMs: 0 });
    expect(feed.state.drivers["max_verstappen"]).toMatchObject({
      gapToLeaderMs: null,
      gapToLeaderLaps: 1,
    });

    // Clearing a sector is not a time.
    expect(feed.update("TimingData", line("1", { Sectors: { "1": { Value: "" } } }))).toEqual([]);
    feed.update(
      "TimingData",
      line("1", {
        Sectors: { "2": { Value: "22.900" } },
        LastLapTime: { Value: "1:35.100" },
        NumberOfLaps: 18,
      }),
      T0 + 5_000,
    );
    expect(feed.state.drivers["max_verstappen"]).toMatchObject({
      lap: 19,
      lapStartedAt: T0 + 5_000,
      lastLapMs: 95_100,
      bestLapMs: 95_100,
      crossing: { sector: 2, at: T0 + 5_000 },
    });
  });

  it("follows pit stops and new tyres, once per set", () => {
    const feed = follow();
    feed.update("TimingData", line("1", { InPit: true }));
    expect(feed.state.drivers["max_verstappen"]?.inPit).toBe(true);
    feed.update(
      "TimingAppData",
      line("1", { Stints: { "1": { Compound: "HARD", New: "true", TotalLaps: 0, StartLaps: 0 } } }),
    );
    expect(feed.state.drivers["max_verstappen"]?.stint).toEqual({
      number: 2,
      compound: "HARD",
      lapStart: 18,
      ageAtStart: 0,
    });
    expect(feed.update("TimingAppData", line("1", { Stints: { "1": { TotalLaps: 1 } } }))).toEqual(
      [],
    );
  });

  it("retires a car that stops, and brings back one that restarts", () => {
    const feed = follow();
    feed.update("TimingData", line("16", { Stopped: true }));
    expect(feed.state.drivers["leclerc"]?.retired).toBe(true);
    feed.update("TimingData", line("16", { Stopped: false }));
    expect(feed.state.drivers["leclerc"]?.retired).toBe(false);
  });

  it("reads race control, track status and partial weather updates", () => {
    const feed = follow();
    feed.update("RaceControlMessages", {
      Messages: {
        "1": {
          Utc: "2024-03-02T16:40:00",
          Category: "Flag",
          Flag: "CHEQUERED",
          Scope: "Track",
          Message: "CHEQUERED FLAG",
        },
      },
    });
    expect(feed.state.raceControl).toHaveLength(2);
    expect(feed.state.trackStatus).toBe("finished");
    feed.update("TrackStatus", { Status: "4", Message: "SCDeployed" });
    expect(feed.state.trackStatus).toBe("sc");
    feed.update("WeatherData", { Rainfall: "1" });
    expect(feed.state.weather).toMatchObject({ airC: 18.6, rainfall: true });
    feed.update("LapCount", { CurrentLap: 19 });
    expect(feed.state.lap).toEqual({ current: 19, total: 57 });
  });

  it("clears the chequered flag when the next part of qualifying starts", () => {
    const f = follow();
    const flag = (Flag: string) => ({
      Messages: { "9": { Utc: "2024-03-02T15:18:00", Category: "Flag", Flag, Message: Flag } },
    });
    f.update("RaceControlMessages", flag("CHEQUERED"));
    expect(f.state.trackStatus).toBe("finished");
    f.update("RaceControlMessages", flag("GREEN"));
    expect(f.state.trackStatus).toBe("clear");
  });

  it("reads qualifying gaps from the part that is on", () => {
    const f = follow();
    f.update("TimingData", { SessionPart: 2 });
    f.update(
      "TimingData",
      line("16", {
        Stats: {
          "0": { TimeDiffToFastest: "+0.900" },
          "1": { TimeDiffToFastest: "+0.250", TimeDifftoPositionAhead: "+0.100" },
        },
      }),
    );
    expect(f.state.drivers["leclerc"]).toMatchObject({ gapToLeaderMs: 250, intervalMs: 100 });
  });

  it("ignores topics and shapes it does not know", () => {
    const feed = follow();
    expect(feed.update("Position.z", "gzipped")).toEqual([]);
    expect(feed.update("TimingData", null)).toEqual([]);
    expect(feed.update("TrackStatus", { Status: "42" })).toEqual([]);
  });
});

describe("mergeFeed", () => {
  it("patches lists by index and objects by key", () => {
    expect(
      mergeFeed({ a: [{ x: 1, y: 1 }, { x: 2 }] }, { a: { "0": { x: 9 }, "2": { x: 3 } } }),
    ).toEqual({
      a: [{ x: 9, y: 1 }, { x: 2 }, { x: 3 }],
    });
    expect(mergeFeed({ a: 1 }, { b: { c: 2 } })).toEqual({ a: 1, b: { c: 2 } });
    expect(mergeFeed([1, 2], [3])).toEqual([3]);
  });
});

describe("parseFeedGap", () => {
  it.each([
    ["+1.234", 1_234, null],
    ["12.5", 12_500, null],
    ["+1:02.345", 62_345, null],
    ["1L", null, 1],
    ["1 L", null, 1],
    ["+2 LAPS", null, 2],
    ["LAP 12", 0, null],
    ["", null, null],
  ])("%s", (value, ms, laps) => {
    expect(parseFeedGap(value)).toEqual({ ms, laps });
  });
});
