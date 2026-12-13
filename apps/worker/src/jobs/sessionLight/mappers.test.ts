import { describe, expect, it } from "vitest";
import { mapSamples, mapWeather } from "./mappers.js";

const ids = (n: number) => (n === 1 ? "max_verstappen" : undefined);
const base = { meeting_key: 1, session_key: 2 };

describe("session-light mappers", () => {
  it("turns numeric gaps into ms and string/null gaps into null", () => {
    const { rows, skipped } = mapSamples(
      [
        {
          ...base,
          driver_number: 1,
          date: "2024-03-02T15:00:00Z",
          gap_to_leader: 1.2345,
          interval: null,
        },
        {
          ...base,
          driver_number: 1,
          date: "2024-03-02T15:00:01Z",
          gap_to_leader: "+1 LAP",
          interval: "+1 LAP",
        },
        { ...base, driver_number: 99, date: "2024-03-02T15:00:02Z", gap_to_leader: 0, interval: 0 },
      ],
      ids,
      2,
    );
    expect(skipped).toBe(1);
    expect(rows.map((r) => [r.gapToLeaderMs, r.intervalMs])).toEqual([
      [1235, null],
      [null, null],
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
