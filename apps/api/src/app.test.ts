import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";

const env = loadEnv({
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  LOG_LEVEL: "silent",
});

describe("GET /healthz", () => {
  it("returns ok with version", async () => {
    const app = buildApp({ env });
    const res = await app.inject({ url: "/healthz" });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ status: string; version: string }>();
    expect(body.status).toBe("ok");
    expect(typeof body.version).toBe("string");
    await app.close();
  });

  it("restricts CORS to WEB_ORIGIN", async () => {
    const app = buildApp({ env });
    const res = await app.inject({
      url: "/healthz",
      headers: { origin: "http://localhost:5173" },
    });
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const other = await app.inject({ url: "/healthz", headers: { origin: "http://evil.test" } });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });
});
