import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { loadFixture } from "./fixtures.js";
import {
  JolpicaConstructors,
  JolpicaConstructorStandings,
  JolpicaDriverStandings,
  JolpicaDrivers,
  JolpicaQualifying,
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

  it("unwraps qualifying results, allowing missing segments", () => {
    const [race] = JolpicaResults.parse(loadFixture("jolpica", "results-2024-r2"));
    const { Results = [], ...rest } = race ?? {};
    const QualifyingResults = Results.slice(0, 2).map(({ number, position, ...r }, i) => ({
      number,
      position,
      Driver: r.Driver,
      Constructor: r.Constructor,
      Q1: "1:28.171",
      ...(i === 0 ? { Q2: "1:28.033", Q3: "1:27.472" } : {}),
    }));
    const out = JolpicaQualifying.parse({
      MRData: { RaceTable: { Races: [{ ...rest, QualifyingResults }] } },
    });
    expect(out[0]?.QualifyingResults.map((r) => r.Q3)).toEqual(["1:27.472", undefined]);
  });

  it("fails when MRData is malformed", () => {
    expect(JolpicaSchedule.safeParse({ MRData: {} }).success).toBe(false);
  });
});
