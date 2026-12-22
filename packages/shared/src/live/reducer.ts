import type { DriverRef, TeamRef } from "../api/dto.js";
import type { LiveBatch, LiveDriver, LiveState } from "./state.js";

export const MAX_RACE_CONTROL = 100;

const min = (a: number | null, b: number): number => (a === null ? b : Math.min(a, b));

export const newLiveDriver = (
  driverNumber: number,
  driver: DriverRef,
  team: TeamRef | null,
): LiveDriver => ({
  driverNumber,
  driver,
  team,
  position: null,
  gapToLeaderMs: null,
  gapToLeaderLaps: null,
  intervalMs: null,
  intervalLaps: null,
  lap: null,
  lapStartedAt: null,
  inPit: false,
  retired: false,
  sectors: [null, null, null],
  bestSectors: [null, null, null],
  crossing: null,
  lastLapMs: null,
  bestLapMs: null,
  stint: null,
});

export const newLiveState = (
  init: Pick<LiveState, "mode" | "session" | "at"> & { drivers: LiveDriver[] },
): LiveState => ({
  mode: init.mode,
  session: init.session,
  at: init.at,
  lap: null,
  trackStatus: "clear",
  weather: null,
  best: { lapMs: null, driverId: null, sectors: [null, null, null] },
  drivers: Object.fromEntries(init.drivers.map((d) => [d.driver.id, d])),
  raceControl: [],
});

/**
 * Folds one batch into the state. Pure: the input is never changed, and parts no event
 * touched keep their identity, so a UI can skip what did not change. Events for unknown
 * drivers are ignored, as is everything before the first reset.
 */
export function liveReducer(
  previous: LiveState | null,
  batch: Omit<LiveBatch, "seq">,
): LiveState | null {
  let state = previous && { ...previous, at: batch.at };
  // Drivers already copied for this batch, which may be written to directly.
  let copied = new Map<string, LiveDriver>();

  for (const event of batch.events) {
    if (event.type === "reset") {
      state = { ...event.state, at: batch.at };
      copied = new Map();
      continue;
    }
    if (state === null) continue;

    const draft = (driverId: string): LiveDriver | undefined => {
      const done = copied.get(driverId);
      if (done) return done;
      const current = state!.drivers[driverId];
      if (!current) return undefined;
      if (copied.size === 0) state!.drivers = { ...state!.drivers };
      const copy = { ...current };
      copied.set(driverId, copy);
      state!.drivers[driverId] = copy;
      return copy;
    };

    switch (event.type) {
      case "timing": {
        const { type, driverId, ...patch } = event;
        const driver = draft(driverId);
        if (driver) Object.assign(driver, patch);
        break;
      }
      case "lap": {
        const driver = draft(event.driverId);
        if (!driver) break;
        driver.lastLapMs = event.lapMs;
        driver.bestLapMs = min(driver.bestLapMs, event.lapMs);
        if (state.best.lapMs === null || event.lapMs < state.best.lapMs) {
          state.best = { ...state.best, lapMs: event.lapMs, driverId: event.driverId };
        }
        break;
      }
      case "sector": {
        const driver = draft(event.driverId);
        if (!driver) break;
        const { ms } = event;
        const i = event.sector as 0 | 1 | 2;
        const sessionBest = state.best.sectors[i];
        const ownBest = driver.bestSectors[i];
        const status =
          sessionBest === null || ms <= sessionBest
            ? "session"
            : ownBest === null || ms <= ownBest
              ? "personal"
              : "slower";
        driver.sectors = i === 0 ? [null, null, null] : [...driver.sectors];
        driver.sectors[i] = { ms, status };
        driver.bestSectors = [...driver.bestSectors];
        driver.bestSectors[i] = min(ownBest, ms);
        driver.crossing = { sector: i, at: event.at };
        if (status === "session") {
          const sectors: LiveState["best"]["sectors"] = [...state.best.sectors];
          sectors[i] = ms;
          state.best = { ...state.best, sectors };
        }
        break;
      }
      case "stint": {
        const { type, driverId, ...stint } = event;
        const driver = draft(driverId);
        if (driver) driver.stint = stint;
        break;
      }
      case "race-control":
        state.raceControl = [...state.raceControl, event.message].slice(-MAX_RACE_CONTROL);
        break;
      case "weather":
        state.weather = event.sample;
        break;
      case "track-status":
        state.trackStatus = event.status;
        break;
      case "lap-count":
        state.lap = { current: event.current, total: event.total };
        break;
    }
  }
  return state;
}

/**
 * Tower order: running cars by position, then those without one by best lap, then
 * retirements in the order they hold.
 */
export function towerOrder(state: Pick<LiveState, "drivers">): LiveDriver[] {
  const last = Number.MAX_SAFE_INTEGER;
  return Object.values(state.drivers).sort(
    (a, b) =>
      Number(a.retired) - Number(b.retired) ||
      (a.position ?? last) - (b.position ?? last) ||
      (a.bestLapMs ?? last) - (b.bestLapMs ?? last) ||
      a.driverNumber - b.driverNumber,
  );
}

/** Laps on the current tyres, counting any they had done before being fitted. */
export function tyreAge(driver: LiveDriver): number | null {
  const { stint, lap } = driver;
  if (!stint || stint.lapStart === null || lap === null) return stint?.ageAtStart ?? null;
  return (stint.ageAtStart ?? 0) + Math.max(0, lap - stint.lapStart);
}
