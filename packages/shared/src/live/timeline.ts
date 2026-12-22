import type { DriverRef, TeamRef, TimingSample } from "../api/dto.js";
import { newLiveDriver, newLiveState } from "./reducer.js";
import type { LiveEvent, LiveState, TrackStatus } from "./state.js";

type Instant = string | Date;
export type TimedEvent = { at: number; event: LiveEvent };

/**
 * A finished session as stored. Both the API's responses and the worker's database rows fit,
 * so the broadcast and the replay page play a session identically.
 */
export interface TimelineInput {
  mode: LiveState["mode"];
  session: LiveState["session"] & { startsAt: Instant; endsAt: Instant };
  entries: Array<{ driverNumber: number; driver: DriverRef; team: TeamRef | null }>;
  laps: Array<{
    driverId: string;
    lapNumber: number;
    lapMs: number | null;
    s1Ms: number | null;
    s2Ms: number | null;
    s3Ms: number | null;
    startedAt: Instant | null;
  }>;
  stints: Array<{
    driverId: string;
    stintNumber: number;
    compound: string | null;
    lapStart: number | null;
    tyreAgeAtStart: number | null;
  }>;
  pitStops: Array<{ driverId: string; durationMs: number | null; at: Instant | null }>;
  raceControl: Array<{
    at: Instant;
    lapNumber: number | null;
    category: string | null;
    flag: string | null;
    scope: string | null;
    message: string | null;
  }>;
  weather: Array<{
    at: Instant;
    airC: number | null;
    trackC: number | null;
    humidity: number | null;
    windMs: number | null;
    windDir: number | null;
    rainfall: boolean | null;
  }>;
  /** Drivers who did not finish; they retire when their last lap ends. */
  retired: string[];
}

export interface Timeline {
  start: number;
  end: number;
  /** The state just before `start`: entries and nothing else. */
  initial: LiveState;
  /** Everything but the timing samples, ordered by time. */
  events: TimedEvent[];
  /** When the first car started each lap. */
  laps: Array<{ lap: number; at: number }>;
  /** Track status changes. */
  statuses: Array<{ status: TrackStatus; at: number }>;
}

const ms = (at: Instant): number => (typeof at === "string" ? Date.parse(at) : at.getTime());

const LEAD_IN_MS = 5_000;
const LEAD_OUT_MS = 20_000;
/** How long after starting an unfinished lap a driver counts as out of the race. */
const RETIRE_AFTER_MS = 120_000;

/** Follows race control messages, tracking which marshal sectors are under yellow. */
export function createTrackStatus(): (m: {
  category: string | null;
  flag: string | null;
  scope: string | null;
  message: string | null;
}) => TrackStatus {
  let status: TrackStatus = "clear";
  const yellow = new Set<string>();
  return ({ category, flag, scope, message }) => {
    const text = message?.toUpperCase() ?? "";
    if (flag === "RED") status = "red";
    else if (flag === "CHEQUERED") status = "finished";
    else if (category === "SafetyCar") {
      if (/\bDEPLOYED\b/.test(text)) status = /\bVIRTUAL\b|\bVSC\b/.test(text) ? "vsc" : "sc";
    } else if (flag === "GREEN" || (flag === "CLEAR" && scope !== "Sector")) {
      yellow.clear();
      status = "clear";
    } else if (flag === "YELLOW" || flag === "DOUBLE YELLOW") {
      yellow.add(/SECTOR (\d+)/.exec(text)?.[1] ?? "track");
      if (status === "clear") status = "yellow";
    } else if (flag === "CLEAR") {
      yellow.delete(/SECTOR (\d+)/.exec(text)?.[1] ?? "track");
      if (status === "yellow" && yellow.size === 0) status = "clear";
    }
    return status;
  };
}

export function sampleEvents(samples: TimingSample[]): TimedEvent[] {
  return samples.map(({ at, ...sample }) => ({
    at: Date.parse(at),
    event: { type: "timing", ...sample },
  }));
}

export function buildTimeline(input: TimelineInput): Timeline {
  const events: TimedEvent[] = [];
  const add = (at: number, event: LiveEvent) => events.push({ at, event });
  const isRace = input.session.kind === "race" || input.session.kind === "sprint";

  const byDriver = Map.groupBy(input.laps, (l) => l.driverId);
  const lapStart = new Map<string, number>();
  const firstStart = new Map<number, number>();
  let lastEvent = -Infinity;

  for (const [driverId, unordered] of byDriver) {
    const laps = unordered.toSorted((a, b) => a.lapNumber - b.lapNumber);
    let previousEnd: number | null = null;
    let previousLap = 0;
    let gone: number | null = null;
    for (const lap of laps) {
      const inferred: number | null = lap.lapNumber === previousLap + 1 ? previousEnd : null;
      const start: number | null = lap.startedAt === null ? inferred : ms(lap.startedAt);
      previousLap = lap.lapNumber;
      previousEnd = null;
      if (start === null) continue;
      lapStart.set(`${driverId}:${lap.lapNumber}`, start);
      firstStart.set(lap.lapNumber, Math.min(firstStart.get(lap.lapNumber) ?? Infinity, start));
      add(start, { type: "timing", driverId, lap: lap.lapNumber, lapStartedAt: start });

      if (lap.s1Ms !== null) {
        const s1At = start + lap.s1Ms;
        add(s1At, { type: "sector", driverId, sector: 0, ms: lap.s1Ms, at: s1At });
        if (lap.s2Ms !== null) {
          const s2At = s1At + lap.s2Ms;
          add(s2At, { type: "sector", driverId, sector: 1, ms: lap.s2Ms, at: s2At });
        }
      }
      if (lap.lapMs !== null) {
        const end: number = start + lap.lapMs;
        if (lap.s3Ms !== null) {
          add(end, { type: "sector", driverId, sector: 2, ms: lap.s3Ms, at: end });
        }
        add(end, { type: "lap", driverId, lapMs: lap.lapMs });
        previousEnd = end;
      }
      gone = start + (lap.lapMs ?? RETIRE_AFTER_MS);
      lastEvent = Math.max(lastEvent, gone);
    }
    if (gone !== null && isRace && input.retired.includes(driverId)) {
      add(gone, { type: "timing", driverId, retired: true, inPit: false });
    }
  }

  const startsAt = ms(input.session.startsAt);
  const laps = [...firstStart].map(([lap, at]) => ({ lap, at })).sort((a, b) => a.at - b.at);
  const start = (isRace ? (laps[0]?.at ?? startsAt) : startsAt) - LEAD_IN_MS;
  const end = lastEvent === -Infinity ? ms(input.session.endsAt) : lastEvent + LEAD_OUT_MS;

  if (isRace) {
    const total = laps.length === 0 ? null : Math.max(...laps.map((l) => l.lap));
    for (const { lap, at } of laps) add(at, { type: "lap-count", current: lap, total });
  }
  for (const s of input.stints) {
    // Fitted when the stint's first lap starts; a stint we cannot place shows from the start.
    const at = lapStart.get(`${s.driverId}:${s.lapStart}`);
    if (at === undefined && s.stintNumber > 1) continue;
    add(s.stintNumber === 1 ? start : (at ?? start), {
      type: "stint",
      driverId: s.driverId,
      number: s.stintNumber,
      compound: s.compound,
      lapStart: s.lapStart,
      ageAtStart: s.tyreAgeAtStart,
    });
  }
  for (const p of input.pitStops) {
    // OpenF1 stamps a stop when the car leaves the pit lane.
    if (p.at === null || p.durationMs === null) continue;
    const exit = ms(p.at);
    add(exit - p.durationMs, { type: "timing", driverId: p.driverId, inPit: true });
    add(exit, { type: "timing", driverId: p.driverId, inPit: false });
  }

  const statusOf = createTrackStatus();
  const statuses: Timeline["statuses"] = [];
  let status: TrackStatus = "clear";
  for (const message of input.raceControl.toSorted((a, b) => ms(a.at) - ms(b.at))) {
    const at = ms(message.at);
    const { lapNumber, category, flag, scope, message: text } = message;
    add(at, {
      type: "race-control",
      message: { at, lapNumber, category, flag, scope, message: text },
    });
    const next = statusOf(message);
    if (next !== status) {
      status = next;
      statuses.push({ status, at });
      add(at, { type: "track-status", status });
    }
  }
  for (const { at, airC, trackC, humidity, windMs, windDir, rainfall } of input.weather) {
    const sample = { at: ms(at), airC, trackC, humidity, windMs, windDir, rainfall };
    add(sample.at, { type: "weather", sample });
  }

  events.sort((a, b) => a.at - b.at);
  const { sessionKey, kind, name, meeting } = input.session;
  return {
    start,
    end,
    initial: newLiveState({
      mode: input.mode,
      session: { sessionKey, kind, name, meeting },
      at: start,
      drivers: input.entries.map((e) => newLiveDriver(e.driverNumber, e.driver, e.team)),
    }),
    events,
    laps,
    statuses,
  };
}

/** Index of the first event later than `t`, in a list ordered by time. */
export function firstAfter(events: ReadonlyArray<{ at: number }>, t: number): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid]!.at <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
