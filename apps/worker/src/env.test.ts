import { describe, expect, it } from "vitest";
import { EnvError, loadWorkerEnv } from "./env.js";

describe("loadWorkerEnv", () => {
  it("applies defaults", () => {
    const env = loadWorkerEnv({ DATABASE_URL: "postgres://x" });
    expect(env.OPENF1_RPS).toBe(3);
    expect(env.OPENF1_RPM).toBe(20);
    expect(env.JOLPICA_RPS).toBe(4);
    expect(env.JOLPICA_RPH).toBe(200);
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("coerces numeric overrides", () => {
    expect(loadWorkerEnv({ DATABASE_URL: "postgres://x", OPENF1_RPM: "10" }).OPENF1_RPM).toBe(10);
  });

  it("names the missing variable", () => {
    expect(() => loadWorkerEnv({})).toThrow(EnvError);
    try {
      loadWorkerEnv({});
    } catch (e) {
      expect((e as EnvError).issues).toEqual([{ name: "DATABASE_URL", message: "is required" }]);
    }
  });

  it("rejects invalid numbers", () => {
    expect(() => loadWorkerEnv({ DATABASE_URL: "postgres://x", OPENF1_RPS: "0" })).toThrow(
      /OPENF1_RPS/,
    );
  });
});
