import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyTransform,
  chunkTimes,
  createOutlinePath,
  fitTrackTransform,
  packChunks,
  projectOutline,
  type LngLat,
  type Point,
} from "./index.js";

describe("packChunks", () => {
  const T0 = Date.parse("2024-03-02T15:00:00Z");
  const sample = (at: number, x = 0) => ({ at, x });

  it("round-trips samples across minute boundaries", () => {
    const samples = [0, 240, 500, 31_000, 60_100, 60_350].map((t, i) => sample(T0 + t, i));
    const chunks = packChunks(samples, ["x"]);
    expect(chunks.map((c) => c.n)).toEqual([4, 2]);
    expect(chunks.flatMap((c) => chunkTimes(c))).toEqual(samples.map((s) => s.at));
    expect(chunks.flatMap((c) => c.columns.x)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("sorts, drops repeated instants and clamps to a smallint", () => {
    const [chunk] = packChunks([sample(T0 + 100, 99_999), sample(T0, 1), sample(T0, 2)], ["x"]);
    expect(chunk).toMatchObject({ t0: T0, dt: [0, 100], columns: { x: [1, 32_767] } });
    expect(packChunks([sample(T0, 99_999)], ["x"], ["x"])[0]?.columns.x).toEqual([99_999]);
  });

  it("splits at a silence a smallint cannot hold", () => {
    const chunks = packChunks([sample(T0), sample(T0 + 40_000)], ["x"]);
    expect(chunks.map((c) => c.t0)).toEqual([T0, T0 + 40_000]);
    expect(chunks.every((c) => c.dt[0] === 0)).toBe(true);
  });
});

describe("createOutlinePath", () => {
  const square: Point[] = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
    [0, 0],
  ];
  it("walks by distance and wraps", () => {
    const path = createOutlinePath(square);
    expect(path.length).toBe(400);
    expect(path.at(0)).toEqual([0, 0]);
    expect(path.at(0.375)).toEqual([100, 50]);
    expect(path.at(1.125)).toEqual([50, 0]);
    expect(path.at(-0.125)).toEqual([0, 50]);
  });
});

describe("fitTrackTransform", () => {
  const outlineOf = (file: string) => {
    const url = new URL(`../../db/seed/circuits/${file}.geojson`, import.meta.url);
    const { features } = JSON.parse(readFileSync(url, "utf8")) as {
      features: Array<{ geometry: { coordinates: LngLat[] } }>;
    };
    return projectOutline(features[0]!.geometry.coordinates).points;
  };

  /** Drives the outline as OpenF1 would see it: turned, mirrored, in decimetres, with noise. */
  function drive(outline: Point[], startFraction: number, reversed: boolean): Point[] {
    const path = createOutlinePath(outline);
    const [cos, sin] = [Math.cos(0.9), Math.sin(0.9)];
    return Array.from({ length: 330 }, (_, i): Point => {
      // Uneven speed: slower through some of the lap than the rest.
      const t = i / 330;
      const done = t + 0.02 * Math.sin(2 * Math.PI * 3 * t);
      const [x, y] = path.at(startFraction + (reversed ? -done : done));
      const [wobbleX, wobbleY] = [Math.sin(i * 1.7) * 2, Math.cos(i * 2.3) * 2];
      const [u, v] = [(x + wobbleX) * 16, -(y + wobbleY) * 16];
      return [u * cos - v * sin - 4200, u * sin + v * cos + 900];
    });
  }

  it.each([
    ["bh-2002", 0, false],
    ["be-1925", 0.37, false],
    ["mc-1929", 0.8, true],
    ["it-1922", 0.05, true],
  ])("recovers %s started at %d, reversed %s", (file, startFraction, reversed) => {
    const outline = outlineOf(file);
    const lap = drive(outline, startFraction, reversed);
    const fit = fitTrackTransform(lap, outline);
    expect(fit).not.toBeNull();
    expect(fit!.rms).toBeLessThan(5);
    expect(fit!.reversed).toBe(reversed);
    const off = Math.abs(fit!.startFraction - startFraction);
    expect(Math.min(off, 1 - off)).toBeLessThan(0.02);
    const [x, y] = applyTransform(fit!.matrix, ...lap[0]!);
    const [ex, ey] = createOutlinePath(outline).at(startFraction);
    expect(Math.hypot(x - ex, y - ey)).toBeLessThan(15);
  });

  it("refuses a lap of a different circuit", () => {
    const lap = drive(outlineOf("mc-1929"), 0, false);
    expect(fitTrackTransform(lap, outlineOf("it-1922"))).toBeNull();
  });

  it("refuses a car that never moved", () => {
    const parked = Array.from({ length: 100 }, (): Point => [10, 10]);
    expect(fitTrackTransform(parked, outlineOf("bh-2002"))).toBeNull();
  });
});
