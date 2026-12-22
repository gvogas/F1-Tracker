import { createOutlinePath } from "./outlinePath.js";
import type { Point } from "./projectOutline.js";

/**
 * Maps OpenF1 x/y onto a circuit's outline plane: X = a·x + b·y + c, Y = d·x + e·y + f.
 * `startFraction` is where the start line falls along the outline, and `reversed` is true
 * when the outline is drawn against the racing direction.
 */
export interface TrackTransform {
  matrix: [a: number, b: number, c: number, d: number, e: number, f: number];
  startFraction: number;
  reversed: boolean;
  /** Root mean square distance from the lap to the outline, in outline units (0–1000). */
  rms: number;
}

const SAMPLES = 240;
/** Above this the lap and the outline are not the same track, or the lap has holes. */
const MAX_RMS = 25;
const REFINEMENTS = 15;

export const applyTransform = (m: TrackTransform["matrix"], x: number, y: number): Point => [
  m[0] * x + m[1] * y + m[2],
  m[3] * x + m[4] * y + m[5],
];

interface Fit {
  matrix: TrackTransform["matrix"];
  error: number;
}

/**
 * Least-squares rotation, scale and shift from `from` to `to`, with an optional mirror.
 * `to` is read as to[(offset + direction·i) mod n].
 */
function fitSimilarity(
  from: Point[],
  to: Point[],
  offset: number,
  direction: 1 | -1,
  mirror: 1 | -1,
): Fit {
  const n = from.length;
  const target = (i: number) => to[(((offset + direction * i) % n) + n) % n]!;
  let [mx, my, tx, ty] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    mx += from[i]![0] / n;
    my += (mirror * from[i]![1]) / n;
    tx += target(i)[0] / n;
    ty += target(i)[1] / n;
  }
  // With points as complex numbers, the best rotation and scale is Σ conj(p)·q / Σ |p|².
  let [re, im, pp, qq] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const px = from[i]![0] - mx;
    const py = mirror * from[i]![1] - my;
    const qx = target(i)[0] - tx;
    const qy = target(i)[1] - ty;
    re += px * qx + py * qy;
    im += px * qy - py * qx;
    pp += px * px + py * py;
    qq += qx * qx + qy * qy;
  }
  if (pp === 0) return { matrix: [0, 0, 0, 0, 0, 0], error: Infinity };
  const [c, s] = [re / pp, im / pp];
  return {
    matrix: [c, -s * mirror, tx - (c * mx - s * my), s, c * mirror, ty - (s * mx + c * my)],
    error: Math.max(0, qq - (re * re + im * im) / pp) / n,
  };
}

/** Points evenly spaced by distance, starting at the first. */
function resample(points: Point[], count: number): Point[] {
  const path = createOutlinePath(points);
  return Array.from({ length: count }, (_, i) => path.at(i / count));
}

/**
 * Fits the x/y trace of one lap, which must start at the start line, to a circuit outline.
 * Neither says where the other begins, which way it runs or how it is turned, so every start
 * offset and direction is tried and the best is refined by matching nearest points.
 * Returns null when nothing fits.
 */
export function fitTrackTransform(lap: Point[], outline: Point[]): TrackTransform | null {
  if (lap.length < 20 || outline.length < 10) return null;
  // Closing the lap makes its spacing comparable with the outline's, which is a loop.
  const from = resample([...lap, lap[0]!], SAMPLES);
  const to = resample(outline, SAMPLES);

  let best: (Fit & { mirror: 1 | -1 }) | null = null;
  for (const mirror of [1, -1] as const) {
    for (const direction of [1, -1] as const) {
      for (let offset = 0; offset < SAMPLES; offset++) {
        const fit = fitSimilarity(from, to, offset, direction, mirror);
        if (best === null || fit.error < best.error) best = { ...fit, mirror };
      }
    }
  }
  if (best === null || best.error === Infinity) return null;

  const fine = resample(outline, SAMPLES * 8);
  const nearest = ([x, y]: Point): number => {
    let index = 0;
    let least = Infinity;
    fine.forEach(([ox, oy], i) => {
      const d = (ox - x) ** 2 + (oy - y) ** 2;
      if (d < least) [least, index] = [d, i];
    });
    return index;
  };
  let { matrix } = best;
  for (let i = 0; i < REFINEMENTS; i++) {
    const matched = from.map(([x, y]) => fine[nearest(applyTransform(matrix, x, y))]!);
    matrix = fitSimilarity(from, matched, 0, 1, best.mirror).matrix;
  }

  const placed = from.map(([x, y]) => applyTransform(matrix, x, y));
  // A fit can also shrink the lap onto a corner, where every point is near the outline.
  const ratio =
    createOutlinePath([...placed, placed[0]!]).length / createOutlinePath(outline).length;
  if (!(ratio > 0.85 && ratio < 1.15)) return null;

  const indices = placed.map(nearest);
  const rms = Math.sqrt(
    placed.reduce((sum, [x, y], i) => {
      const [ox, oy] = fine[indices[i]!]!;
      return sum + (ox - x) ** 2 + (oy - y) ** 2;
    }, 0) / SAMPLES,
  );
  if (!(rms <= MAX_RMS)) return null;

  // Sum the steps between matches the short way round: the sign gives the direction.
  const n = fine.length;
  let travelled = 0;
  for (let i = 1; i < indices.length; i++) {
    let step = indices[i]! - indices[i - 1]!;
    if (step > n / 2) step -= n;
    if (step < -n / 2) step += n;
    travelled += step;
  }
  return { matrix, startFraction: indices[0]! / n, reversed: travelled < 0, rms };
}
