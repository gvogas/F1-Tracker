import { describe, expect, it } from "vitest";
import { OpenF1Session } from "./openf1.js";
import { loadFixture } from "./fixtures.js";
import { mapSessionKind } from "./sessionKind.js";

describe("mapSessionKind", () => {
  it("maps known names", () => {
    expect(mapSessionKind("Sprint Shootout", "Qualifying")).toBe("sprint_qualifying");
    expect(mapSessionKind("Sprint Qualifying", "Qualifying")).toBe("sprint_qualifying");
    expect(mapSessionKind("Sprint", "Race")).toBe("sprint");
    expect(mapSessionKind("Race", "Race")).toBe("race");
    expect(mapSessionKind("Qualifying", "Qualifying")).toBe("qualifying");
    expect(mapSessionKind("Practice 2", "Practice")).toBe("practice");
    expect(mapSessionKind("Day 2", "Practice")).toBe("practice");
  });

  it("throws with the unknown name", () => {
    expect(() => mapSessionKind("Mystery", "Unknown")).toThrow(/Mystery/);
  });

  it("maps every recorded 2024 session", () => {
    const sessions = OpenF1Session.parse(loadFixture("openf1", "sessions-2024"));
    expect(sessions.length).toBeGreaterThan(50);
    for (const s of sessions) {
      expect(() => mapSessionKind(s.session_name, s.session_type)).not.toThrow();
    }
  });
});
