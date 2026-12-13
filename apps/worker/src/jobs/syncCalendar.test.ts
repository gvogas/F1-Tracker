import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { createUpstreamClient } from "../upstream/client.js";
import { syncCalendar } from "./syncCalendar.js";

const { meetings, sessions, circuits } = schema;

function fixture(path: string): JsonBodyType {
  const url = new URL(`../../../../packages/shared/test/fixtures/${path}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as JsonBodyType;
}

const meetings2023 = fixture("openf1/meetings-2023.json") as unknown[];
const sessions2023 = fixture("openf1/sessions-2023.json") as Array<{ session_key: number }>;

let openf1Hits = 0;
const server = setupServer(
  http.get("https://api.openf1.org/v1/meetings", ({ request }) => {
    openf1Hits++;
    expect(new URL(request.url).searchParams.get("year")).toBe("2023");
    return HttpResponse.json(meetings2023);
  }),
  http.get("https://api.openf1.org/v1/sessions", () => {
    openf1Hits++;
    return HttpResponse.json(sessions2023);
  }),
  http.get("https://api.jolpi.ca/ergast/f1/2023.json", () =>
    HttpResponse.json(fixture("jolpica/schedule-2023.json")),
  ),
);

const silent = { info() {}, warn() {}, error() {} };

describe("syncCalendar", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  const limits = { perSecond: 1000 };
  const openf1 = createUpstreamClient({
    name: "openf1",
    baseUrl: "https://api.openf1.org/v1",
    limits,
  });
  const jolpica = createUpstreamClient({
    name: "jolpica",
    baseUrl: "https://api.jolpi.ca/ergast/f1",
    limits,
  });

  beforeAll(async () => {
    testDb = await startTestDb();
    server.listen({ onUnhandledRequest: "error" });
  });
  afterAll(async () => {
    server.close();
    await testDb?.stop();
  });
  beforeEach(async () => {
    openf1Hits = 0;
    await testDb.db.delete(sessions);
    await testDb.db.delete(meetings);
    await testDb.db.delete(circuits);
  });
  afterEach(() => server.resetHandlers());

  const run = (now?: () => Date) =>
    syncCalendar({ db: testDb.db, openf1, jolpica, log: silent, ...(now ? { now } : {}) }, 2023);

  it("upserts every OpenF1 meeting and session", async () => {
    let jolpicaHits = 0;
    server.use(
      http.get("https://api.jolpi.ca/ergast/f1/2023.json", () => {
        jolpicaHits++;
        return HttpResponse.json(fixture("jolpica/schedule-2023.json"));
      }),
    );
    const result = await run();
    // Positive interception check: /meetings + /sessions each hit once, Jolpica once.
    expect(openf1Hits).toBe(2);
    expect(jolpicaHits).toBe(1);
    expect(result).toEqual({ meetings: meetings2023.length, sessions: sessions2023.length });
    expect(await testDb.db.select().from(meetings)).toHaveLength(meetings2023.length);
    expect(await testDb.db.select().from(sessions)).toHaveLength(sessions2023.length);
  });

  it("leaves Emilia Romagna 2023 (cancelled) with null round and circuit", async () => {
    await run();
    const [row] = await testDb.db.select().from(meetings).where(eq(meetings.meetingKey, 1209));
    expect(row).toBeDefined();
    expect(row?.round).toBeNull();
    expect(row?.circuitId).toBeNull();
  });

  it("stores Pre-Season Testing 2023 with null round and circuit", async () => {
    await run();
    const [row] = await testDb.db.select().from(meetings).where(eq(meetings.meetingKey, 1140));
    expect(row).toBeDefined();
    expect(row?.round).toBeNull();
    expect(row?.circuitId).toBeNull();
  });

  it("matches Bahrain 2023 to round 1 / bahrain with an outline", async () => {
    await run();
    const [row] = await testDb.db.select().from(meetings).where(eq(meetings.round, 1));
    expect(row?.circuitId).toBe("bahrain");
    expect(row?.season).toBe(2023);
    const [c] = await testDb.db.select().from(circuits).where(eq(circuits.id, "bahrain"));
    expect(c?.lat).toBeCloseTo(26.0325, 3);
    expect(c?.outlineLength).toBeGreaterThan(0);
    expect((c?.outline as unknown[]).length).toBeGreaterThan(10);
    expect(c?.openf1Transform).toBeNull();
  });

  it("only upserts circuits of matched races and is idempotent", async () => {
    await run();
    const counts = async () => [
      (await testDb.db.select().from(meetings)).length,
      (await testDb.db.select().from(sessions)).length,
      (await testDb.db.select().from(circuits)).length,
    ];
    const first = await counts();
    await run();
    expect(await counts()).toEqual(first);
    expect(first[2]).toBeGreaterThan(15);
  });

  it("warns and skips a session with an unknown name instead of aborting the season", async () => {
    const bogus = { ...sessions2023[0]!, session_key: 999999, session_name: "Warm-up Lap Party" };
    server.use(
      http.get("https://api.openf1.org/v1/sessions", () =>
        HttpResponse.json([...sessions2023, bogus]),
      ),
    );
    const warnings: string[] = [];
    const log = { ...silent, warn: (m: string) => void warnings.push(m) };
    const result = await syncCalendar({ db: testDb.db, openf1, jolpica, log }, 2023);
    expect(result).toEqual({ meetings: meetings2023.length, sessions: sessions2023.length });
    expect(warnings.some((w) => w.includes("999999"))).toBe(true);
  });

  it("defers without calling OpenF1 inside a live window", async () => {
    await run();
    const [s] = await testDb.db.select().from(sessions).limit(1);
    if (!s) throw new Error("no session seeded");
    openf1Hits = 0;
    const now = new Date(s.startsAt.getTime() + 10 * 60_000);
    const result = await run(() => now);
    expect(result).toEqual({ deferredUntil: new Date(s.endsAt.getTime() + 30 * 60_000) });
    expect(openf1Hits).toBe(0);
  });
});
