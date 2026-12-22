import type { Lap, LiveState, Stint } from "@slipstream/shared";

/** When each lap was finished, in order. */
export const lapEnds = (laps: Lap[]): number[] =>
  laps
    .flatMap((l) =>
      l.startedAt === null || l.lapMs === null ? [] : [Date.parse(l.startedAt) + l.lapMs],
    )
    .sort((a, b) => a - b);

/**
 * How far each driver was behind the first car to finish the same lap, for laps finished by
 * `now`. A replay must not show laps that have not happened yet.
 */
export function gapsByLap(laps: Lap[], now: number): Map<string, Array<{ x: number; y: number }>> {
  const ends = laps.flatMap((l) =>
    l.startedAt === null || l.lapMs === null
      ? []
      : [{ driverId: l.driverId, lap: l.lapNumber, at: Date.parse(l.startedAt) + l.lapMs }],
  );
  const first = new Map<number, number>();
  for (const { lap, at } of ends) first.set(lap, Math.min(first.get(lap) ?? Infinity, at));
  const gaps = new Map<string, Array<{ x: number; y: number }>>();
  for (const { driverId, lap, at } of ends.sort((a, b) => a.lap - b.lap)) {
    if (at > now) continue;
    let line = gaps.get(driverId);
    if (!line) gaps.set(driverId, (line = []));
    line.push({ x: lap, y: at - first.get(lap)! });
  }
  return gaps;
}

export interface StintBar {
  number: number;
  compound: string | null;
  from: number;
  to: number;
}

/** Each driver's stints up to the lap they are on. */
export function stintBars(stints: Stint[], live: LiveState): Map<string, StintBar[]> {
  const bars = new Map<string, StintBar[]>();
  for (const s of stints.toSorted((a, b) => a.stintNumber - b.stintNumber)) {
    const lap = live.drivers[s.driverId]?.lap;
    if (!lap) continue;
    const from = s.lapStart ?? 1;
    if (from > lap) continue;
    const bar = {
      number: s.stintNumber,
      compound: s.compound,
      from,
      to: Math.min(s.lapEnd ?? lap, lap),
    };
    const list = bars.get(s.driverId);
    if (list) list.push(bar);
    else bars.set(s.driverId, [bar]);
  }
  return bars;
}
