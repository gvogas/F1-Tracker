import {
  newLiveDriver,
  newLiveState,
  parseLapTime,
  type DriverRef,
  type LiveEvent,
  type LiveState,
  type TeamRef,
  type TrackStatus,
} from "@slipstream/shared";

export const TOPICS = [
  "DriverList",
  "LapCount",
  "RaceControlMessages",
  "SessionInfo",
  "TimingAppData",
  "TimingData",
  "TrackStatus",
  "WeatherData",
];

export type LiveEntry = { driverNumber: number; driver: DriverRef; team: TeamRef | null };

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const number = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
/** The feed sends lists whole at first, then as objects keyed by index. */
const items = (v: unknown): Array<[number, unknown]> =>
  Array.isArray(v)
    ? v.map((item, i): [number, unknown] => [i, item])
    : isObject(v)
      ? Object.entries(v).map(([k, item]): [number, unknown] => [Number(k), item])
      : [];

/** Applies a feed change: objects merge by key, and objects keyed by index patch lists. */
export function mergeFeed(current: unknown, change: unknown): unknown {
  if (!isObject(change)) return change;
  if (Array.isArray(current)) {
    const list = [...(current as unknown[])];
    for (const [i, item] of items(change)) {
      if (Number.isInteger(i) && i >= 0) list[i] = mergeFeed(list[i], item);
    }
    return list;
  }
  const base = isObject(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(change)) base[key] = mergeFeed(base[key], value);
  return base;
}

/** "+1.234", "1:02.345", "1L", "+2 LAPS", or "LAP 12" for the leader. */
export function parseFeedGap(value: string): { ms: number | null; laps: number | null } {
  const s = value.trim();
  if (/^LAP \d+$/i.test(s)) return { ms: 0, laps: null };
  const lapped = /^\+?(\d+)\s*L(?:AP)?S?$/i.exec(s);
  if (lapped) return { ms: null, laps: Number(lapped[1]) };
  return { ms: parseLapTime(s.replace(/^\+/, "")), laps: null };
}

const TRACK_STATUS: Record<string, TrackStatus> = {
  "1": "clear",
  "2": "yellow",
  "4": "sc",
  "5": "red",
  "6": "vsc",
  "7": "vsc",
};

/** Feed times are UTC without saying so. */
const utc = (v: unknown): number | null => {
  const s = text(v);
  if (s === null) return null;
  const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(t) ? null : t;
};

export interface F1Adapter {
  /** The state on connecting, from the current value of every topic. */
  start(topics: Record<string, unknown>, at: number): LiveEvent[];
  update(topic: string, data: unknown, at: number): LiveEvent[];
}

/**
 * Translates F1 Live Timing topics into live events. It keeps the feed's own merged state,
 * because a change often makes sense only next to what it changes.
 */
export function createF1Adapter(session: LiveState["session"], entries: LiveEntry[]): F1Adapter {
  const idOf = new Map(entries.map((e) => [String(e.driverNumber), e.driver.id]));
  const raw: Json = {};
  /** What was last sent for each driver's tyres, to send changes only. */
  const fitted = new Map<string, string>();

  /** Set by a chequered flag. In qualifying one ends each part, and green starts the next. */
  let finished = false;

  const lineOf = (topic: string, car: string): Json => {
    const topicState = raw[topic];
    const lines = isObject(topicState) ? topicState["Lines"] : undefined;
    const line = isObject(lines) ? lines[car] : undefined;
    return isObject(line) ? line : {};
  };

  function timing(car: string, driverId: string, change: Json, at: number, initial: boolean) {
    const events: LiveEvent[] = [];
    const patch: Omit<Extract<LiveEvent, { type: "timing" }>, "type" | "driverId"> = {};
    const position = number(change["Position"]);
    if (position !== null) patch.position = position;

    // Races report gaps; practice reports the difference in best lap, and so does qualifying,
    // once for each part.
    const part = number((raw["TimingData"] as Json)["SessionPart"]);
    const stats = items(change["Stats"]).find(([i]) => i === (part ?? 1) - 1)?.[1];
    const best = isObject(stats) ? stats : change;
    const gap = change["GapToLeader"] ?? best["TimeDiffToFastest"];
    if (typeof gap === "string") {
      const { ms, laps } = parseFeedGap(gap);
      patch.gapToLeaderMs = ms;
      patch.gapToLeaderLaps = laps;
    }
    const ahead = change["IntervalToPositionAhead"];
    const interval = isObject(ahead)
      ? ahead["Value"]
      : // The feed spells it both ways.
        (best["TimeDiffToPositionAhead"] ?? best["TimeDifftoPositionAhead"]);
    if (typeof interval === "string") {
      const { ms, laps } = parseFeedGap(interval);
      patch.intervalMs = ms;
      patch.intervalLaps = laps;
    }
    if (typeof change["InPit"] === "boolean") patch.inPit = change["InPit"];
    if ("Retired" in change || "Stopped" in change) {
      const line = lineOf("TimingData", car);
      patch.retired = line["Retired"] === true || line["Stopped"] === true;
    }
    const done = number(change["NumberOfLaps"]);

    const sectors = items(change["Sectors"]).flatMap(([i, s]): LiveEvent[] => {
      const ms = isObject(s) && typeof s["Value"] === "string" ? parseLapTime(s["Value"]) : null;
      return ms === null || i > 2 ? [] : [{ type: "sector", driverId, sector: i, ms, at }];
    });
    const lapOf = (key: string): LiveEvent[] => {
      const value = change[key];
      const ms =
        isObject(value) && typeof value["Value"] === "string" ? parseLapTime(value["Value"]) : null;
      return ms === null ? [] : [{ type: "lap", driverId, lapMs: ms }];
    };

    if (initial) {
      // When the car crossed these lines is unknown, so only the times that need no clock count.
      if (done !== null) patch.lap = done + 1;
      events.push(...lapOf("BestLapTime"), ...lapOf("LastLapTime"));
    } else {
      events.push(...sectors, ...lapOf("LastLapTime"));
      if (done !== null) {
        patch.lap = done + 1;
        patch.lapStartedAt = at;
      }
    }
    if (Object.keys(patch).length > 0) events.push({ type: "timing", driverId, ...patch });
    return events;
  }

  function tyres(car: string, driverId: string): LiveEvent[] {
    const stints = items(lineOf("TimingAppData", car)["Stints"]);
    const last = stints.at(-1);
    if (!last || !isObject(last[1])) return [];
    const [index, stint] = last as [number, Json];
    const compound = text(stint["Compound"]);
    const key = `${index}:${compound}`;
    if (fitted.get(driverId) === key) return [];
    fitted.set(driverId, key);
    const ageAtStart = number(stint["StartLaps"]) ?? 0;
    const lap = (number(lineOf("TimingData", car)["NumberOfLaps"]) ?? 0) + 1;
    const lapsDone = Math.max(0, (number(stint["TotalLaps"]) ?? ageAtStart) - ageAtStart);
    return [
      {
        type: "stint",
        driverId,
        number: index + 1,
        compound: compound === "UNKNOWN" ? null : compound,
        lapStart: Math.max(1, lap - lapsDone),
        ageAtStart,
      },
    ];
  }

  function translate(topic: string, change: unknown, at: number, initial: boolean): LiveEvent[] {
    if (!isObject(change)) return [];
    switch (topic) {
      case "TimingData":
      case "TimingAppData": {
        const lines = isObject(change["Lines"]) ? change["Lines"] : {};
        return Object.entries(lines).flatMap(([car, line]) => {
          const driverId = idOf.get(car);
          if (driverId === undefined || !isObject(line)) return [];
          return topic === "TimingData"
            ? timing(car, driverId, line, at, initial)
            : tyres(car, driverId);
        });
      }
      case "RaceControlMessages":
        return items(change["Messages"]).flatMap(([, m]): LiveEvent[] => {
          if (!isObject(m)) return [];
          const flag = text(m["Flag"]);
          const message: LiveEvent = {
            type: "race-control",
            message: {
              at: utc(m["Utc"]) ?? at,
              lapNumber: number(m["Lap"]),
              category: text(m["Category"]),
              flag,
              scope: text(m["Scope"]),
              message: text(m["Message"]),
            },
          };
          if (flag === "CHEQUERED") {
            finished = true;
            return [message, { type: "track-status", status: "finished" }];
          }
          if (flag === "GREEN" && finished) {
            finished = false;
            return [message, { type: "track-status", status: "clear" }];
          }
          return [message];
        });
      case "TrackStatus": {
        const status = TRACK_STATUS[String(change["Status"])];
        return status ? [{ type: "track-status", status }] : [];
      }
      case "LapCount": {
        const merged = raw["LapCount"] as Json;
        const current = number(merged["CurrentLap"]);
        const total = number(merged["TotalLaps"]);
        return current === null ? [] : [{ type: "lap-count", current, total }];
      }
      case "WeatherData": {
        const w = raw["WeatherData"] as Json;
        const rain = number(w["Rainfall"]);
        return [
          {
            type: "weather",
            sample: {
              at,
              airC: number(w["AirTemp"]),
              trackC: number(w["TrackTemp"]),
              humidity: number(w["Humidity"]),
              windMs: number(w["WindSpeed"]),
              windDir: number(w["WindDirection"]),
              rainfall: rain === null ? null : rain > 0,
            },
          },
        ];
      }
      default:
        return [];
    }
  }

  return {
    start(topics, at) {
      fitted.clear();
      finished = false;
      for (const topic of TOPICS) raw[topic] = topics[topic] ?? {};
      const state = newLiveState({
        mode: "live",
        session,
        at,
        drivers: entries.map((e) => newLiveDriver(e.driverNumber, e.driver, e.team)),
      });
      return [
        { type: "reset", state },
        ...TOPICS.flatMap((topic) => translate(topic, raw[topic], at, true)),
      ];
    },
    update(topic, data, at) {
      if (!TOPICS.includes(topic)) return [];
      raw[topic] = mergeFeed(raw[topic], data);
      return translate(topic, data, at, false);
    },
  };
}
