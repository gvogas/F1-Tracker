import { describe, expect, it } from "vitest";
import { loadFixture } from "./upstream/fixtures.js";
import { OpenF1Driver } from "./upstream/openf1.js";
import { JolpicaResults } from "./upstream/jolpica.js";
import { resolveEntries, type JolpicaEntry, type OpenF1Entry } from "./identity.js";

const of1 = (driver_number: number, last_name: string, team_name = "Team"): OpenF1Entry => ({
  driver_number,
  last_name,
  team_name,
});
const jp = (
  driverId: string,
  familyName: string,
  extra: Partial<JolpicaEntry> = {},
): JolpicaEntry => ({ driverId, familyName, constructorId: "c", ...extra });

describe("resolveEntries", () => {
  it("matches accented surnames", () => {
    const out = resolveEntries({
      openf1: [of1(27, "Hülkenberg")],
      jolpica: [jp("hulkenberg", "Hülkenberg", { permanentNumber: "27", number: "27" })],
    });
    expect(out.resolved).toEqual([{ driver_number: 27, driver_id: "hulkenberg", team_id: "c" }]);
  });

  it("matches spaced surnames across casing", () => {
    const out = resolveEntries({
      openf1: [of1(21, "de Vries")],
      jolpica: [jp("de_vries", "De Vries", { number: "21" })],
    });
    expect(out.resolved[0]?.driver_id).toBe("de_vries");
  });

  it("resolves the Jeddah 2024 fixture, Bearman #38 at Ferrari", () => {
    const drivers = OpenF1Driver.parse(loadFixture("openf1", "drivers-jeddah-race"));
    const races = JolpicaResults.parse(loadFixture("jolpica", "results-2024-r2"));
    const input = {
      openf1: drivers.map((d) => ({
        driver_number: d.driver_number,
        last_name: d.last_name ?? "",
        team_name: d.team_name ?? "",
      })),
      jolpica: (races[0]?.Results ?? []).map((r) => ({
        driverId: r.Driver.driverId,
        permanentNumber: r.Driver.permanentNumber,
        familyName: r.Driver.familyName,
        constructorId: r.Constructor.constructorId,
        number: r.number,
      })),
    };
    const out = resolveEntries(input);
    expect(out.resolved.find((r) => r.driver_number === 38)).toEqual({
      driver_number: 38,
      driver_id: "bearman",
      team_id: "ferrari",
    });
    const nums = out.resolved.map((r) => r.driver_number);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
  });

  it("resolves Verstappen racing as #1 with permanentNumber 33", () => {
    const out = resolveEntries({
      openf1: [of1(1, "Verstappen")],
      jolpica: [jp("max_verstappen", "Verstappen", { number: "1", permanentNumber: "33" })],
    });
    expect(out.resolved[0]?.driver_id).toBe("max_verstappen");
  });

  it("reports no_match with the raw input row", () => {
    const row = of1(99, "Nobody");
    const out = resolveEntries({ openf1: [row], jolpica: [jp("x", "Other", { number: "99" })] });
    expect(out.resolved).toEqual([]);
    expect(out.unresolved).toEqual([{ driver_number: 99, reason: "no_match", raw: row }]);
  });

  it("never matches on number alone", () => {
    const out = resolveEntries({
      openf1: [of1(5, "Alpha")],
      jolpica: [jp("beta", "Beta", { number: "5" })],
    });
    expect(out.unresolved[0]?.reason).toBe("no_match");
  });

  it("is ambiguous when same-surname entries match no number", () => {
    const out = resolveEntries({
      openf1: [of1(5, "Smith")],
      jolpica: [jp("a_smith", "Smith", { number: "7" }), jp("b_smith", "Smith", { number: "8" })],
    });
    expect(out.unresolved[0]?.reason).toBe("ambiguous");
  });

  it("disambiguates same-surname entries by number", () => {
    const out = resolveEntries({
      openf1: [of1(7, "Smith")],
      jolpica: [jp("a_smith", "Smith", { number: "7" }), jp("b_smith", "Smith", { number: "8" })],
    });
    expect(out.resolved[0]?.driver_id).toBe("a_smith");
  });

  it("falls back to a unique surname when numbers differ", () => {
    const out = resolveEntries({
      openf1: [of1(4, "Norris")],
      jolpica: [jp("norris", "Norris", { number: "1" })],
    });
    expect(out.resolved[0]?.driver_id).toBe("norris");
  });

  it("marks both ambiguous when two drivers claim one Jolpica entry", () => {
    const out = resolveEntries({
      openf1: [of1(30, "Lawson"), of1(40, "Lawson")],
      jolpica: [jp("lawson", "Lawson", { number: "99" })],
    });
    expect(out.resolved).toEqual([]);
    expect(out.unresolved.map((u) => [u.driver_number, u.reason])).toEqual([
      [30, "ambiguous"],
      [40, "ambiguous"],
    ]);
  });

  it("lets the number match win a claim over a surname-only fallback (Leclerc #16 vs #39)", () => {
    const out = resolveEntries({
      openf1: [of1(16, "Leclerc", "Ferrari"), of1(39, "Leclerc", "Ferrari")],
      jolpica: [jp("leclerc", "Leclerc", { number: "16", permanentNumber: "16" })],
    });
    expect(out.resolved.map((r) => [r.driver_number, r.driver_id])).toEqual([[16, "leclerc"]]);
    expect(out.unresolved.map((u) => [u.driver_number, u.reason])).toEqual([[39, "no_match"]]);
  });
});

describe("resolveEntries season fallback", () => {
  const ferrari = (n: number, name: string) => of1(n, name, "Ferrari");
  const results = [
    jp("leclerc", "Leclerc", { number: "16", permanentNumber: "16", constructorId: "ferrari" }),
    jp("bearman", "Bearman", { number: "38", permanentNumber: "87", constructorId: "ferrari" }),
  ];
  const seasonDrivers = [
    { driverId: "leclerc", familyName: "Leclerc", permanentNumber: "16" },
    { driverId: "sainz", familyName: "Sainz", permanentNumber: "55" },
    { driverId: "bearman", familyName: "Bearman", permanentNumber: "87" },
  ];

  it("resolves a driver missing from the round via season drivers and a teammate's team", () => {
    const out = resolveEntries({
      openf1: [ferrari(16, "Leclerc"), ferrari(55, "Sainz")],
      jolpica: results,
      seasonDrivers,
    });
    expect(out.resolved).toEqual([
      { driver_number: 16, driver_id: "leclerc", team_id: "ferrari" },
      { driver_number: 55, driver_id: "sainz", team_id: "ferrari" },
    ]);
    expect(out.unresolved).toEqual([]);
  });

  it("never reuses a driver already resolved in the session (Arthur Leclerc stays unresolved)", () => {
    const out = resolveEntries({
      openf1: [ferrari(16, "Leclerc"), ferrari(39, "Leclerc")],
      jolpica: results,
      seasonDrivers,
    });
    expect(out.resolved.map((r) => r.driver_number)).toEqual([16]);
    expect(out.unresolved.map((u) => [u.driver_number, u.reason])).toEqual([[39, "no_match"]]);
  });

  it("stays unresolved when no teammate resolved the team", () => {
    const out = resolveEntries({
      openf1: [of1(55, "Sainz", "Williams")],
      jolpica: results,
      seasonDrivers,
    });
    expect(out.resolved).toEqual([]);
    expect(out.unresolved.map((u) => u.reason)).toEqual(["no_match"]);
  });

  it("stays unresolved for drivers outside the season list (FP1 rookies)", () => {
    const out = resolveEntries({
      openf1: [ferrari(16, "Leclerc"), ferrari(97, "Shwartzman")],
      jolpica: results,
      seasonDrivers,
    });
    expect(out.unresolved.map((u) => u.driver_number)).toEqual([97]);
  });

  it("does not let two rows claim one season driver", () => {
    const out = resolveEntries({
      openf1: [ferrari(16, "Leclerc"), ferrari(55, "Sainz"), ferrari(56, "Sainz")],
      jolpica: results,
      seasonDrivers: seasonDrivers.map((d) => ({ ...d, permanentNumber: undefined })),
    });
    expect(out.unresolved.map((u) => [u.driver_number, u.reason])).toEqual([
      [55, "ambiguous"],
      [56, "ambiguous"],
    ]);
  });
});
