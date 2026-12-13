import { describe, expect, it } from "vitest";
import { loadFixture } from "./fixtures.js";
import { OpenMeteoHourly } from "./openmeteo.js";

describe("OpenMeteoHourly", () => {
  it("parses the Bahrain forecast", () => {
    const r = OpenMeteoHourly.safeParse(loadFixture("openmeteo", "forecast-bahrain"));
    expect(r.success).toBe(true);
  });

  it("fails without hourly.time", () => {
    expect(OpenMeteoHourly.safeParse({ hourly: {} }).success).toBe(false);
  });
});
