import type { Point } from "./projectOutline.js";

export interface OutlinePath {
  length: number;
  /** The point a fraction of the way round; whole turns wrap. */
  at(fraction: number): Point;
}

/** Walks a closed outline by distance. */
export function createOutlinePath(points: ReadonlyArray<Point>): OutlinePath {
  if (points.length < 2) throw new Error("createOutlinePath needs at least 2 points");
  const distance = [0];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    distance.push(distance[i - 1]! + Math.hypot(bx - ax, by - ay));
  }
  const length = distance.at(-1)!;
  return {
    length,
    at(fraction) {
      const target = (((fraction % 1) + 1) % 1) * length;
      let lo = 1;
      let hi = points.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (distance[mid]! < target) lo = mid + 1;
        else hi = mid;
      }
      const [ax, ay] = points[lo - 1]!;
      const [bx, by] = points[lo]!;
      const span = distance[lo]! - distance[lo - 1]!;
      const t = span === 0 ? 0 : (target - distance[lo - 1]!) / span;
      return [ax + (bx - ax) * t, ay + (by - ay) * t];
    },
  };
}
