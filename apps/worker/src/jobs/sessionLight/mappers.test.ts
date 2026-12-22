import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JolpicaResults } from "@slipstream/shared";
import { mapQualifying, mapSamples, mapWeather } from "./mappers.js";

type Gap = number | string | null;

const ids = (n: number) => (n === 1 ? "max_verstappen" : undefined);
const base = { meeting_key: 1, session_key: 2 };

describe("session-light mappers", () => {
  const at = (s: number) => `2024-03-02T15:00:0${s}.000000+00:00`;
  const gap = (driver_number: number, s: number, gap_to_leader: Gap, interval: Gap) => ({
    ...base,
    driver_number,
    date: at(s),
    gap_to_leader,
    interval,
  });
  const pos = (driver_number: number, s: number, position: number | null) => ({
    ...base,
    driver_number,
    date: at(s),
    position,
  });

  it("splits gaps into ms and laps down, skipping unresolved drivers", () => {
    const { rows, skipped } = mapSamples(
      [
        gap(1, 0, 1.2345, null),
        gap(1, 1, "+1 LAP", 0.5),
        gap(1, 2, "+2 LAPS", "+1 LAP"),
        gap(1, 3, "unknown", null),
        gap(99, 4, 0, 0),
      ],
      [],
      ids,
      2,
    );
    expect(skipped).toBe(1);
    expect(
      rows.map((r) => [r.gapToLeaderMs, r.gapToLeaderLaps, r.intervalMs, r.intervalLaps]),
    ).toEqual([
      [1235, null, null, null],
      [null, 1, 500, null],
      [null, 2, null, 1],
      [null, null, null, null],
    ]);
  });

  it("merges positions and intervals into complete, time-ordered rows per driver", () => {
    const { rows, skipped } = mapSamples(
      [gap(1, 4, 2, 1), gap(1, 2, 3, 1), gap(2, 2, 0, 0)],
      [pos(1, 0, 5), pos(1, 3, 4), pos(1, 4, 3), pos(2, 1, 1), pos(1, 5, null)],
      (n) => ({ 1: "max_verstappen", 2: "perez" })[n],
      2,
    );
    expect(skipped).toBe(1); // the null position
    const of = (id: string) =>
      rows
        .filter((r) => r.driverId === id)
        .map((r) => [r.at.getUTCSeconds(), r.position, r.gapToLeaderMs]);
    expect(of("max_verstappen")).toEqual([
      [0, 5, null],
      [2, 5, 3000],
      [3, 4, 3000], // gap carried onto the position change
      [4, 3, 2000], // same instant: one row
    ]);
    expect(of("perez")).toEqual([
      [1, 1, null],
      [2, 1, 0],
    ]);
    const times = rows.map((r) => r.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("uses the last segment with a time as the qualifying time", () => {
    const race = JolpicaResults.parse(
      JSON.parse(
        readFileSync(
          new URL(
            "../../../../../packages/shared/test/fixtures/jolpica/results-2024-r1.json",
            import.meta.url,
          ),
          "utf8",
        ),
      ),
    )[0]!;
    const quali = (i: number, q: { Q1?: string; Q2?: string; Q3?: string }) => ({
      ...race.Results[i]!,
      ...q,
    });
    const rows = mapQualifying(
      [
        {
          ...race,
          QualifyingResults: [
            quali(0, { Q1: "1:30.031", Q2: "1:29.374", Q3: "1:29.179" }),
            quali(1, { Q1: "1:30.221", Q2: "1:29.932", Q3: "" }),
            quali(2, {}),
          ],
        },
      ],
      2,
    );
    expect(rows.map((r) => [r.position, r.q1Ms, r.q2Ms, r.q3Ms, r.timeMs])).toEqual([
      [1, 90_031, 89_374, 89_179, 89_179],
      [2, 90_221, 89_932, null, 89_932],
      [3, null, null, null, null],
    ]);
  });

  it("maps rainfall to a boolean, keeping null", () => {
    const w = (rainfall: number | null) => ({
      ...base,
      date: "2024-03-02T15:00:00Z",
      air_temperature: 1,
      track_temperature: 2,
      humidity: 3,
      pressure: 4,
      rainfall,
      wind_direction: 5,
      wind_speed: 6,
    });
    expect(mapWeather([w(0), w(1), w(null)], 2).map((r) => r.rainfall)).toEqual([
      false,
      true,
      null,
    ]);
  });
});
