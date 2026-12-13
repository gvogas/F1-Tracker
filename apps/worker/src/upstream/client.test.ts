import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createUpstreamClient, UpstreamHttpError, UpstreamSchemaError } from "./client.js";
import { createRateLimiter } from "./rateLimiter.js";

const BASE = "https://upstream.test";
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const make = (over: Partial<Parameters<typeof createUpstreamClient>[0]> = {}) =>
  createUpstreamClient({
    name: "openf1",
    baseUrl: BASE,
    limits: { perSecond: 1000 },
    random: () => 0,
    ...over,
  });

const Rows = z.array(z.object({ id: z.number() }));

describe("rateLimiter", () => {
  it("never starts more than perMinute calls in any trailing minute", async () => {
    const limiter = createRateLimiter({ perSecond: 3, perMinute: 30 });
    const starts: number[] = [];
    const jobs = Array.from({ length: 35 }, () =>
      limiter.acquire().then(() => starts.push(Date.now())),
    );
    await vi.advanceTimersByTimeAsync(70_000);
    await Promise.all(jobs);
    expect(starts).toHaveLength(35);
    for (const s of starts) {
      expect(starts.filter((x) => x >= s && x < s + 60_000).length).toBeLessThanOrEqual(30);
      expect(starts.filter((x) => x >= s && x < s + 1_000).length).toBeLessThanOrEqual(3);
    }
  });
});

describe("upstream client", () => {
  it("lets exactly 30 of 35 concurrent calls complete within 60s at 3/s, 30/min", async () => {
    server.use(http.get(`${BASE}/ok`, () => HttpResponse.json([])));
    const client = make({ limits: { perSecond: 3, perMinute: 30 } });
    const done: number[] = [];
    const calls = Array.from({ length: 35 }, () =>
      client.get("/ok", {}, Rows).then(() => done.push(Date.now())),
    );
    await vi.advanceTimersByTimeAsync(59_900);
    expect(done).toHaveLength(30);
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toHaveLength(30);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(calls);
    expect(done).toHaveLength(35);
    expect(done[30]).toBeGreaterThanOrEqual(60_000);
  });

  it("retries a 429 once, then resolves", async () => {
    let n = 0;
    server.use(
      http.get(`${BASE}/r`, () =>
        ++n === 1 ? new HttpResponse(null, { status: 429 }) : HttpResponse.json([{ id: 1 }]),
      ),
    );
    const p = make().get("/r", {}, Rows);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(p).resolves.toEqual([{ id: 1 }]);
    expect(n).toBe(2);
  });

  it("honours Retry-After seconds and HTTP dates, capped at 60s", async () => {
    let n = 0;
    server.use(
      http.get(`${BASE}/ra`, () =>
        ++n === 1
          ? new HttpResponse(null, { status: 503, headers: { "Retry-After": "5" } })
          : HttpResponse.json([]),
      ),
    );
    let p = make().get("/ra", {}, Rows);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    await expect(p).resolves.toEqual([]);

    n = 0;
    server.use(
      http.get(`${BASE}/cap`, () =>
        ++n === 1
          ? new HttpResponse(null, { status: 429, headers: { "Retry-After": "9999" } })
          : HttpResponse.json([]),
      ),
    );
    p = make().get("/cap", {}, Rows);
    await vi.advanceTimersByTimeAsync(60_100);
    await expect(p).resolves.toEqual([]);

    n = 0;
    server.use(
      http.get(`${BASE}/date`, () =>
        ++n === 1
          ? new HttpResponse(null, {
              status: 429,
              headers: { "Retry-After": new Date(Date.now() + 8_000).toUTCString() },
            })
          : HttpResponse.json([]),
      ),
    );
    p = make().get("/date", {}, Rows);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(p).resolves.toEqual([]);
  });

  it("gives up after maxRetries with UpstreamHttpError", async () => {
    let n = 0;
    server.use(
      http.get(`${BASE}/down`, () => {
        n++;
        return new HttpResponse(null, { status: 500 });
      }),
    );
    const p = make({ maxRetries: 2 }).get("/down", {}, Rows);
    const assertion = expect(p).rejects.toMatchObject({ name: "UpstreamHttpError", status: 500 });
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(n).toBe(3);
  });

  it("rejects a 404 with UpstreamHttpError and does not retry", async () => {
    let n = 0;
    server.use(
      http.get(`${BASE}/missing`, () => {
        n++;
        return HttpResponse.json({ detail: "No results found." }, { status: 404 });
      }),
    );
    const err = await make()
      .get("/missing", {}, Rows)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamHttpError);
    expect(err).toMatchObject({ source: "openf1", path: "/missing", status: 404 });
    expect(n).toBe(1);
  });

  it("rejects a bad payload with UpstreamSchemaError naming the path", async () => {
    server.use(http.get(`${BASE}/bad`, () => HttpResponse.json([{ id: "x" }])));
    const err = await make()
      .get("/bad", {}, Rows)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamSchemaError);
    expect(err).toMatchObject({ source: "openf1", path: "/bad" });
    expect((err as UpstreamSchemaError).issues.length).toBeGreaterThan(0);
    expect((err as Error).message).toContain("/bad");
  });

  it("does not double the slash when baseUrl ends with /", async () => {
    server.use(http.get(`${BASE}/slash`, () => HttpResponse.json([])));
    await expect(make({ baseUrl: `${BASE}/` }).get("/slash", {}, Rows)).resolves.toEqual([]);
  });

  it("resolves a 200 with [] to []", async () => {
    server.use(http.get(`${BASE}/empty`, () => HttpResponse.json([])));
    await expect(make().get("/empty", {}, Rows)).resolves.toEqual([]);
  });

  it("retries network errors", async () => {
    let n = 0;
    server.use(
      http.get(`${BASE}/net`, () => (++n === 1 ? HttpResponse.error() : HttpResponse.json([]))),
    );
    const p = make().get("/net", {}, Rows);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(p).resolves.toEqual([]);
    expect(n).toBe(2);
  });

  it("omits undefined query params, encodes values, sends a User-Agent", async () => {
    let seen: Request | undefined;
    server.use(
      http.get(`${BASE}/q`, ({ request }) => {
        seen = request;
        return HttpResponse.json([]);
      }),
    );
    await make().get("/q", { a: "x y&z", b: undefined, c: 3 }, Rows);
    const url = new URL(seen!.url);
    expect(url.searchParams.get("a")).toBe("x y&z");
    expect(url.searchParams.has("b")).toBe(false);
    expect(url.searchParams.get("c")).toBe("3");
    expect(seen!.headers.get("user-agent")).toBe("slipstream-ingest");
  });
});
