import { describe, expect, it } from "vitest";
import { formatGap, formatInterval, formatLapTime, formatRaceTime, parseLapTime } from "./index.js";

describe("parseLapTime", () => {
  it("parses m:ss.mmm and ss.mmm, and round-trips formatLapTime", () => {
    expect(parseLapTime("1:29.374")).toBe(89_374);
    expect(parseLapTime("59.999")).toBe(59_999);
    expect(parseLapTime("1:29.3")).toBe(89_300);
    expect(parseLapTime(formatLapTime(94_221))).toBe(94_221);
  });
  it("returns null for anything that is not a lap time", () => {
    for (const text of ["", "DNF", "1:29", "+1.234"]) expect(parseLapTime(text)).toBeNull();
  });
});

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

describe("formatRaceTime", () => {
  it("adds hours, padding the minutes", () => {
    expect(formatRaceTime(5_504_742)).toBe("1:31:44.742");
    expect(formatRaceTime(7_265_003)).toBe("2:01:05.003");
    expect(formatRaceTime(3_600_000)).toBe("1:00:00.000");
  });

  it("reads as a lap time under an hour", () => {
    expect(formatRaceTime(1_805_010)).toBe("30:05.010");
  });
});
