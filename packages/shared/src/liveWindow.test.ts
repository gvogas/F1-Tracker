import { describe, expect, it } from "vitest";
import { LIVE_WINDOW_AFTER_MS, LIVE_WINDOW_BEFORE_MS, liveWindowEnd } from "./liveWindow.js";

const session = {
  starts_at: new Date("2026-05-01T14:00:00Z"),
  ends_at: new Date("2026-05-01T16:00:00Z"),
};
const at = (hhmm: string) => new Date(`2026-05-01T${hhmm}:00Z`);

describe("liveWindowEnd", () => {
  it("exposes 30 minute margins", () => {
    expect(LIVE_WINDOW_BEFORE_MS).toBe(30 * 60_000);
    expect(LIVE_WINDOW_AFTER_MS).toBe(30 * 60_000);
  });

  it("is null just before the window", () => {
    expect(liveWindowEnd(at("13:29"), [session])).toBeNull();
  });

  it("is inclusive at the start boundary", () => {
    expect(liveWindowEnd(at("13:30"), [session])).toEqual(at("16:30"));
  });

  it("is inclusive at the end boundary", () => {
    expect(liveWindowEnd(at("16:30"), [session])).toEqual(at("16:30"));
  });

  it("is null just after the window", () => {
    expect(liveWindowEnd(at("16:31"), [session])).toBeNull();
  });

  it("is null with no sessions", () => {
    expect(liveWindowEnd(at("15:00"), [])).toBeNull();
  });

  it("returns the latest end across overlapping windows", () => {
    const other = { starts_at: at("15:00"), ends_at: at("18:00") };
    expect(liveWindowEnd(at("15:30"), [session, other])).toEqual(at("18:30"));
    expect(liveWindowEnd(at("15:30"), [other, session])).toEqual(at("18:30"));
  });
});
