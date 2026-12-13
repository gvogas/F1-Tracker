import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { loadFixture } from "./fixtures.js";
import {
  JolpicaConstructors,
  JolpicaConstructorStandings,
  JolpicaDriverStandings,
  JolpicaDrivers,
  JolpicaResults,
  JolpicaSchedule,
  JolpicaSprintResults,
} from "./jolpica.js";

const cases: [string, ZodType][] = [
  ["schedule-2023", JolpicaSchedule],
  ["schedule-2024", JolpicaSchedule],
  ["results-2024-r1", JolpicaResults],
  ["results-2024-r2", JolpicaResults],
  ["driverStandings-2024-r2", JolpicaDriverStandings],
  ["constructorStandings-2024-r2", JolpicaConstructorStandings],
  ["drivers-2024", JolpicaDrivers],
  ["constructors-2024", JolpicaConstructors],
];

describe("Jolpica schemas", () => {
  it.each(cases)("parses fixture %s", (name, schema) => {
    expect(schema.safeParse(loadFixture("jolpica", name)).success).toBe(true);
  });

  it("unwraps results with Bearman at Ferrari", () => {
    const races = JolpicaResults.parse(loadFixture("jolpica", "results-2024-r2"));
    const row = races[0]?.Results.find((r) => r.Driver.driverId === "bearman");
    expect(row?.number).toBe("38");
    expect(row?.Constructor.constructorId).toBe("ferrari");
  });

  it("unwraps sprint results to the same shape as race results", () => {
    const races = JolpicaResults.parse(loadFixture("jolpica", "results-2024-r2"));
    const body = {
      MRData: {
        RaceTable: {
          Races: races.map(({ Results, ...race }) => ({ ...race, SprintResults: Results })),
        },
      },
    };
    const sprint = JolpicaSprintResults.parse(body);
    expect(sprint[0]?.Results).toHaveLength(races[0]?.Results.length ?? -1);
  });

  it("fails when MRData is malformed", () => {
    expect(JolpicaSchedule.safeParse({ MRData: {} }).success).toBe(false);
  });
});
