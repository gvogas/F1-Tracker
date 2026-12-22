import {
  applyTransform,
  chunkTimes,
  createOutlinePath,
  estimateLapFraction,
  firstAfter,
  type CarChunk,
  type Circuit,
  type LiveDriver,
  type LiveState,
  type LocationChunk,
  type Point,
  type SessionDetail,
  type TrackTransform,
} from "@slipstream/shared";
import { windowOf } from "../lib/api";

/** Where cars are on the circuit's outline plane. */
export interface PositionSource {
  /** True when positions are worked out from timing rather than measured. */
  estimated: boolean;
  /** Null when the car is not on track or its place is unknown. */
  at(driver: LiveDriver, state: LiveState, now: number): Point | null;
}

/** A car not seen for this long is in the garage, or stopped somewhere we cannot know. */
const LOST_MS = 4 * 60_000;
/** Corrections up to this part of a lap are eased in; larger ones are jumps. */
const EASE_WITHIN = 0.15;
const EASE_MS = 250;

export function createEstimatedSource(
  outline: NonNullable<Circuit["outline"]>,
  start: SessionDetail["start"],
  wall: () => number = () => performance.now(),
): PositionSource {
  const path = createOutlinePath(outline);
  const { fraction: origin, reversed } = start ?? { fraction: 0, reversed: false };
  const shown = new Map<string, { fraction: number; at: number }>();
  return {
    estimated: true,
    at(driver, state, now) {
      const seen = Math.max(driver.crossing?.at ?? 0, driver.lapStartedAt ?? 0);
      if (seen > 0 && now - seen > LOST_MS) return null;
      const target = estimateLapFraction(driver, state, now);
      if (target === null) return null;
      const previous = shown.get(driver.driver.id);
      const at = wall();
      let fraction = target;
      if (previous) {
        const off = ((target - previous.fraction + 1.5) % 1) - 0.5;
        if (Math.abs(off) < EASE_WITHIN) {
          fraction = previous.fraction + off * (1 - Math.exp(-(at - previous.at) / EASE_MS));
        }
      }
      shown.set(driver.driver.id, { fraction: ((fraction % 1) + 1) % 1, at });
      return path.at(origin + (reversed ? -fraction : fraction));
    },
  };
}

interface Trace {
  at: number[];
  x: number[];
  y: number[];
}

/** Longest pause between two samples that a car can be drawn moving across. */
const MAX_GAP_MS = 5_000;

const traces = new WeakMap<LocationChunk[], Map<string, Trace>>();

/** Joins each driver's chunks. Remembered, because decoding a window takes a while. */
function decode(chunks: LocationChunk[]): Map<string, Trace> {
  const known = traces.get(chunks);
  if (known) return known;
  const byDriver = new Map<string, Trace>();
  for (const chunk of chunks) {
    let trace = byDriver.get(chunk.driverId);
    if (!trace) byDriver.set(chunk.driverId, (trace = { at: [], x: [], y: [] }));
    for (const at of chunkTimes(chunk)) trace.at.push(at);
    for (const x of chunk.xs) trace.x.push(x);
    for (const y of chunk.ys) trace.y.push(y);
  }
  traces.set(chunks, byDriver);
  return byDriver;
}

/** Index of the first value above `t` in an ascending list. */
function upperBound(values: number[], t: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Measured positions, from telemetry windows by index. */
export function createGpsSource(
  windows: ReadonlyMap<number, LocationChunk[]>,
  transform: Pick<TrackTransform, "matrix">,
): PositionSource {
  return {
    estimated: false,
    at(driver, _state, now) {
      const chunks = windows.get(windowOf(now));
      const trace = chunks && decode(chunks).get(driver.driver.id);
      if (!trace) return null;
      const next = upperBound(trace.at, now);
      const last = next - 1;
      if (last < 0) return null;
      const [t0, t1] = [trace.at[last]!, trace.at[next]];
      const [x0, y0] = [trace.x[last]!, trace.y[last]!];
      if (t1 === undefined || t1 - t0 > MAX_GAP_MS) {
        return now - t0 > MAX_GAP_MS ? null : applyTransform(transform.matrix, x0, y0);
      }
      const f = (now - t0) / (t1 - t0);
      return applyTransform(
        transform.matrix,
        x0 + (trace.x[next]! - x0) * f,
        y0 + (trace.y[next]! - y0) * f,
      );
    },
  };
}

export interface CarReading {
  speed: number;
  throttle: number;
  brake: number;
  gear: number;
  rpm: number;
  drsOpen: boolean;
}

/** OpenF1's values for an open flap; the rest are off, eligible or unknown. */
const DRS_OPEN = [10, 12, 14];

/** The car's latest reading at `now`, or null when there is none recent. */
export function readCar(chunks: CarChunk[], now: number): CarReading | null {
  const starts = chunks.map((c) => ({ at: Date.parse(c.t0) }));
  const chunk = chunks[firstAfter(starts, now) - 1];
  if (!chunk) return null;
  const times = chunkTimes(chunk);
  const i = upperBound(times, now) - 1;
  if (i < 0 || now - times[i]! > MAX_GAP_MS) return null;
  return {
    speed: chunk.speed[i]!,
    // The feed sometimes reports 104 for "no reading".
    throttle: Math.min(100, chunk.throttle[i]!),
    brake: Math.min(100, chunk.brake[i]!),
    gear: chunk.gear[i]!,
    rpm: chunk.rpm[i]!,
    drsOpen: DRS_OPEN.includes(chunk.drs[i]!),
  };
}
