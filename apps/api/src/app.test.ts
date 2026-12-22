import { createDb } from "@slipstream/db";
import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";
import { createHub } from "./liveHub.js";

const env = loadEnv({
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  LOG_LEVEL: "silent",
});

// postgres.js connects lazily, so nothing here needs a database.
const client = createDb(env.DATABASE_URL);
const { db } = client;
const live = createHub();
afterAll(() => client.close());

describe("GET /healthz", () => {
  it("returns ok with version", async () => {
    const app = buildApp({ env, db, live });
    const res = await app.inject({ url: "/healthz" });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ status: string; version: string }>();
    expect(body.status).toBe("ok");
    expect(typeof body.version).toBe("string");
    await app.close();
  });

  it("accepts WEB_ORIGIN with a trailing slash", () => {
    const { WEB_ORIGIN } = loadEnv({ ...env, WEB_ORIGIN: "https://app.example.com/" } as never);
    expect(WEB_ORIGIN).toBe("https://app.example.com");
  });

  it("answers 400 to input no database could match", async () => {
    const app = buildApp({ env, db, live });
    for (const url of [
      "/api/drivers/%00",
      "/api/sessions/1/timing?from=0000-01-01T00:00:00Z&to=0000-01-01T00:05:00Z",
      "/api/sessions/1/telemetry?kind=car&drivers=%00&from=2024-01-01T00:00:00Z&to=2024-01-01T00:05:00Z",
    ]) {
      expect((await app.inject({ url })).statusCode, url).toBe(400);
    }
    await app.close();
  });

  it("restricts CORS to WEB_ORIGIN", async () => {
    const app = buildApp({ env, db, live });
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

describe("app", () => {
  it("documents every route at /docs/json", async () => {
    const app = buildApp({ env, db, live });
    const res = await app.inject({ url: "/docs/json" });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json<{ paths: object }>().paths).sort()).toEqual([
      "/api/calendar/{season}",
      "/api/drivers/{driverId}",
      "/api/drivers/{driverId}/seasons/{season}",
      "/api/home",
      "/api/live/snapshot",
      "/api/live/stream",
      "/api/me/favourites",
      "/api/sessions/{sessionKey}",
      "/api/sessions/{sessionKey}/laps",
      "/api/sessions/{sessionKey}/pit-stops",
      "/api/sessions/{sessionKey}/race-control",
      "/api/sessions/{sessionKey}/results",
      "/api/sessions/{sessionKey}/stints",
      "/api/sessions/{sessionKey}/telemetry",
      "/api/sessions/{sessionKey}/timing",
      "/api/sessions/{sessionKey}/weather",
      "/api/standings/{season}/constructors",
      "/api/standings/{season}/drivers",
      "/api/standings/{season}/races",
    ]);
    await app.close();
  });

  it("hides internal errors behind a generic 500", async () => {
    const broken = {} as typeof db;
    const app = buildApp({ env, db: broken, live });
    const res = await app.inject({ url: "/api/standings/2024/drivers" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      statusCode: 500,
      error: "Internal Server Error",
      message: "Something went wrong",
    });
    await app.close();
  });

  it("counts visitors behind a proxy apart, and ignores forged addresses without one", async () => {
    const url = "/api/calendar/1999";
    const from = (app: ReturnType<typeof buildApp>, ip: string) =>
      app.inject({ url, headers: { "x-forwarded-for": ip } }).then((r) => r.statusCode);
    const proxied = buildApp({
      env: { ...env, RATE_LIMIT_PER_MINUTE: 1, TRUST_PROXY_HOPS: 1 },
      db,
      live,
    });
    expect(await from(proxied, "203.0.113.1")).toBe(400);
    expect(await from(proxied, "203.0.113.2")).toBe(400);
    // Only the address the proxy itself added counts.
    expect(await from(proxied, "198.51.100.9, 203.0.113.1")).toBe(429);
    await proxied.close();

    const direct = buildApp({ env: { ...env, RATE_LIMIT_PER_MINUTE: 1 }, db, live });
    expect(await from(direct, "203.0.113.1")).toBe(400);
    expect(await from(direct, "203.0.113.2")).toBe(429);
    await direct.close();
  });

  it("compresses large answers and still revalidates them", async () => {
    const app = buildApp({ env, db, live });
    const url = "/docs/json";
    const plain = await app.inject({ url, headers: { "accept-encoding": "identity" } });
    const packed = await app.inject({ url, headers: { "accept-encoding": "br" } });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(packed.headers["content-encoding"]).toBe("br");
    expect(packed.rawPayload.length).toBeLessThan(plain.rawPayload.length / 3);
    expect(packed.headers["vary"]).toMatch(/accept-encoding/i);
    const etag = packed.headers["etag"] as string;
    expect(etag).toMatch(/^W\//);
    const again = await app.inject({
      url,
      headers: { "accept-encoding": "br", "if-none-match": etag },
    });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
    await app.close();
  });

  it("rate limits the API but not /healthz", async () => {
    const app = buildApp({ env: { ...env, RATE_LIMIT_PER_MINUTE: 1 }, db, live });
    const url = "/api/calendar/1999"; // rejected by validation, so no query runs
    expect((await app.inject({ url })).statusCode).toBe(400);
    const limited = await app.inject({ url });
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ statusCode: 429, error: "Too Many Requests" });
    expect((await app.inject({ url: "/healthz" })).statusCode).toBe(200);
    await app.close();
  });
});
