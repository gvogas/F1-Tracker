import { describe, expect, it } from "vitest";
import { formatGap, formatInterval, formatLapTime } from "./index.js";

describe("formatLapTime", () => {
  it("formats m:ss.mmm", () => {
    expect(formatLapTime(94221)).toBe("1:34.221");
    expect(formatLapTime(59999)).toBe("0:59.999");
    expect(formatLapTime(3_723_004)).toBe("62:03.004");
  });
  it("handles zero", () => {
    expect(formatLapTime(0)).toBe("0:00.000");
  });
  it("throws RangeError on negative or non-finite input", () => {
    expect(() => formatLapTime(-1)).toThrow(RangeError);
    expect(() => formatLapTime(Number.NaN)).toThrow(RangeError);
    expect(() => formatLapTime(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe("formatGap", () => {
  it("formats positive gaps", () => {
    expect(formatGap(1234)).toBe("+1.234");
    expect(formatGap(0)).toBe("+0.000");
  });
  it("returns an em dash for null", () => {
    expect(formatGap(null)).toBe("—");
  });
  it("renders lapped cars, ignoring ms", () => {
    expect(formatGap(95000, { lapped: 1 })).toBe("+1 LAP");
    expect(formatGap(0, { lapped: 3 })).toBe("+3 LAPS");
    expect(formatGap(null, { lapped: 2 })).toBe("+2 LAPS");
  });
  it("ignores lapped: 0", () => {
    expect(formatGap(1234, { lapped: 0 })).toBe("+1.234");
  });
  it("formats gaps over a minute as seconds", () => {
    expect(formatGap(65_432)).toBe("+65.432");
  });
});

describe("formatInterval", () => {
  it("formats intervals", () => {
    expect(formatInterval(987)).toBe("+0.987");
  });
  it("returns an em dash for null", () => {
    expect(formatInterval(null)).toBe("—");
  });
});
