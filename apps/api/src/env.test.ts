import { describe, expect, it } from "vitest";
import { EnvError, loadEnv } from "./env.js";

describe("loadEnv", () => {
  it("throws naming DATABASE_URL when missing", () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
    try {
      loadEnv({});
    } catch (e) {
      expect(e).toBeInstanceOf(EnvError);
      expect((e as EnvError).issues.map((i) => i.name)).toContain("DATABASE_URL");
    }
  });

  it("lists every failing var", () => {
    expect(() => loadEnv({ PORT: "abc", DATABASE_URL: "nope" })).toThrow(/PORT[\s\S]*DATABASE_URL/);
  });

  it("applies defaults", () => {
    const env = loadEnv({ DATABASE_URL: "postgres://u:p@localhost:5432/db" });
    expect(env.PORT).toBe(3000);
    expect(env.RATE_LIMIT_PER_MINUTE).toBe(300);
    expect(env.WEB_ORIGIN).toBe("http://localhost:5173");
    expect(env.LOG_LEVEL).toBe("info");
  });
});
