import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createUpstreamClient } from "./client.js";
import { memoizeClient } from "./memo.js";

const BASE = "https://example.test";
const Rows = z.array(z.object({ id: z.number() }));
let hits = 0;
let fail = false;
const server = setupServer(
  http.get(`${BASE}/rows`, () => {
    hits++;
    return fail ? new HttpResponse(null, { status: 400 }) : HttpResponse.json([{ id: 1 }]);
  }),
);

describe("memoizeClient", () => {
  beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
  afterAll(() => server.close());
  const make = () =>
    memoizeClient(
      createUpstreamClient({ name: "jolpica", baseUrl: BASE, limits: { perSecond: 1000 } }),
    );

  it("fetches identical path+query once, distinct queries separately", async () => {
    hits = 0;
    const c = make();
    await Promise.all([c.get("/rows", { a: 1, b: 2 }, Rows), c.get("/rows", { b: 2, a: 1 }, Rows)]);
    await c.get("/rows", { a: 1, b: 2 }, Rows);
    expect(hits).toBe(1);
    await c.get("/rows", { a: 2 }, Rows);
    expect(hits).toBe(2);
  });

  it("does not cache failures", async () => {
    hits = 0;
    const c = make();
    fail = true;
    await expect(c.get("/rows", {}, Rows)).rejects.toThrow(/400/);
    fail = false;
    await expect(c.get("/rows", {}, Rows)).resolves.toEqual([{ id: 1 }]);
    expect(hits).toBe(2);
  });
});
