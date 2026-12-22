import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { loadFixture } from "./fixtures.js";
import {
  OpenF1CarData,
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Location,
  OpenF1Meeting,
  OpenF1Pit,
  OpenF1Position,
  OpenF1RaceControl,
  OpenF1Session,
  OpenF1Stint,
  OpenF1Weather,
} from "./openf1.js";

const cases: [string, ZodType][] = [
  ["meetings-2023", OpenF1Meeting],
  ["sessions-2024", OpenF1Session],
  ["sessions-1229", OpenF1Session],
  ["drivers-9472", OpenF1Driver],
  ["drivers-jeddah-race", OpenF1Driver],
  ["laps-9472", OpenF1Lap],
  ["stints-9472", OpenF1Stint],
  ["pit-9472", OpenF1Pit],
  ["intervals-9472", OpenF1Interval],
  ["race_control-9472", OpenF1RaceControl],
  ["weather-9472", OpenF1Weather],
  ["location-9472", OpenF1Location],
  ["car_data-9472", OpenF1CarData],
];

describe("OpenF1 schemas", () => {
  it.each(cases)("parses fixture %s", (name, schema) => {
    const data = loadFixture("openf1", name);
    expect(Array.isArray(data) && data.length > 0).toBe(true);
    expect(schema.safeParse(data).success).toBe(true);
  });

  it("fails when lap_number is missing", () => {
    const laps = loadFixture("openf1", "laps-9472") as Record<string, unknown>[];
    const broken = laps.map((l) => {
      const copy = { ...l };
      delete copy.lap_number;
      return copy;
    });
    expect(OpenF1Lap.safeParse(broken).success).toBe(false);
  });

  it("parses position rows and rejects one without a driver number", () => {
    const row = {
      date: "2024-03-02T14:03:36.000000+00:00",
      session_key: 9472,
      meeting_key: 1229,
      driver_number: 1,
      position: 1,
    };
    expect(OpenF1Position.safeParse([row]).success).toBe(true);
    expect(OpenF1Position.safeParse([{ ...row, driver_number: undefined }]).success).toBe(false);
  });

  it("allows unknown extra fields", () => {
    const laps = loadFixture("openf1", "laps-9472") as Record<string, unknown>[];
    const extra = laps.map((l) => ({ ...l, brand_new_field: 1 }));
    expect(OpenF1Lap.safeParse(extra).success).toBe(true);
  });

  it("includes Bearman for Ferrari in the Jeddah drivers", () => {
    const drivers = OpenF1Driver.parse(loadFixture("openf1", "drivers-jeddah-race"));
    const b = drivers.find((d) => d.driver_number === 38);
    expect(b?.name_acronym).toBe("BEA");
    expect(b?.team_name).toBe("Ferrari");
  });
});
