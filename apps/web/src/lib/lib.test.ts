import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forecastAt } from "./datetime";
import { formatPoints, resultLabel } from "./resultLabel";
import { parseSeason, seasons } from "./season";

describe("season", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-06-01T00:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists every covered season, newest first", () => {
    expect(seasons()).toEqual([2026, 2025, 2024, 2023]);
  });

  it("defaults to this year and rejects seasons we do not cover", () => {
    expect(parseSeason(undefined)).toBe(2026);
    expect(parseSeason("2024")).toBe(2024);
    for (const bad of ["2022", "2027", "2024.5", "abc", ""]) expect(parseSeason(bad)).toBeNull();
  });
});

describe("resultLabel", () => {
  it.each([
    [1, "Finished", "1"],
    [16, "Lapped", "16"],
    [19, "Retired", "DNF"],
    [20, "Did not start", "DNS"],
    [20, "Disqualified", "DSQ"],
    [3, null, "3"],
    [null, null, "–"],
  ])("%s %s reads %s", (position, status, label) => {
    expect(resultLabel(position, status)).toBe(label);
  });
});

it("formats points without float noise", () => {
  expect([formatPoints(25), formatPoints(12.5), formatPoints(0.1 + 0.2)]).toEqual([
    "25",
    "12.5",
    "0.3",
  ]);
});

it("finds the forecast hour covering a session's start", () => {
  const hour = (at: string) => ({ at, tempC: 20, rainProb: 10, windKmh: 5 });
  const forecast = [hour("2026-06-05T11:00:00Z"), hour("2026-06-05T12:00:00Z")];
  expect(forecastAt(forecast, "2026-06-05T11:30:00Z")).toBe(forecast[0]);
  expect(forecastAt(forecast, "2026-06-05T12:00:00Z")).toBe(forecast[1]);
  expect(forecastAt(forecast, "2026-06-05T13:00:00Z")).toBeUndefined();
});
