import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JolpicaSchedule } from "@slipstream/shared";
import { circuitMap, loadCircuitLine } from "./circuits.js";

function circuitIds(season: number): string[] {
  const url = new URL(
    `../../shared/test/fixtures/jolpica/schedule-${season}.json`,
    import.meta.url,
  );
  const parsed = JolpicaSchedule.parse(JSON.parse(readFileSync(url, "utf8")));
  return parsed.map((r) => r.Circuit.circuitId);
}

describe("circuitMap", () => {
  for (const season of [2023, 2024]) {
    it(`covers every ${season} circuit with a vendored file`, () => {
      const ids = circuitIds(season);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        const file = circuitMap[id];
        expect(file, `no mapping for ${id}`).toBeDefined();
        const url = new URL(`../seed/circuits/${file}.geojson`, import.meta.url);
        expect(existsSync(url), `missing file for ${id}`).toBe(true);
      }
    });
  }
});

describe("loadCircuitLine", () => {
  it("returns [lng, lat] pairs for a vendored circuit", () => {
    const line = loadCircuitLine("bahrain");
    expect(line?.length).toBeGreaterThan(10);
    expect(line?.[0]?.[0]).toBeCloseTo(50.51, 1);
    expect(line?.[0]?.[1]).toBeCloseTo(26.03, 1);
  });
  it("returns null for an unknown circuit", () => {
    expect(loadCircuitLine("nowhere")).toBeNull();
  });
});
