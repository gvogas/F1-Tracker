import { describe, expect, it } from "vitest";
import { didStart, isClassified, isDnf } from "./raceStatus.js";

describe("race status", () => {
  it.each([
    ["Finished", true, true, false],
    ["Lapped", true, true, false],
    ["+1 Lap", true, true, false],
    ["+2 Laps", true, true, false],
    ["Retired", false, true, true],
    ["Engine", false, true, true],
    ["Disqualified", false, true, false],
    ["Did not start", false, false, false],
    [null, false, false, false],
  ])("%s", (status, classified, started, dnf) => {
    expect(isClassified(status)).toBe(classified);
    expect(didStart(status)).toBe(started);
    expect(isDnf(status)).toBe(dnf);
  });
});
