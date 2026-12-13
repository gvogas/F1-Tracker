import { describe, expect, it } from "vitest";
import { projectOutline } from "./projectOutline.js";

const rect: Array<[number, number]> = [
  [0, 0],
  [2, 0],
  [2, 1],
  [0, 1],
];

describe("projectOutline", () => {
  it("scales the longer axis to 0-1000 and preserves aspect ratio", () => {
    const { points } = projectOutline(rect);
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    expect(Math.min(...xs)).toBeCloseTo(0, 0);
    expect(Math.max(...xs)).toBeCloseTo(1000, 0);
    expect(Math.min(...ys)).toBeCloseTo(0, 0);
    expect(Math.max(...ys)).toBeCloseTo(500, 0);
  });

  it("closes the loop", () => {
    const { points } = projectOutline(rect);
    expect(points[points.length - 1]).toEqual(points[0]);
    expect(points).toHaveLength(5);
  });

  it("does not duplicate the closing point when already closed", () => {
    const { points } = projectOutline([...rect, [0, 0]]);
    expect(points).toHaveLength(5);
  });

  it("has positive length", () => {
    expect(projectOutline(rect).length).toBeGreaterThan(0);
  });

  it("flips y so north is up", () => {
    const { points } = projectOutline(rect);
    // [0,0] is south-west -> bottom (large y); [0,1] is north-west -> top (y 0)
    expect(points[0]![1]).toBeGreaterThan(points[3]![1]);
  });

  it("throws on fewer than 2 points", () => {
    expect(() => projectOutline([[0, 0]])).toThrow();
  });
});
