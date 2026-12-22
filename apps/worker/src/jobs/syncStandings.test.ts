import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { createUpstreamClient } from "../upstream/client.js";
import { syncStandings } from "./syncStandings.js";

function loadFixture(source: string, name: string): unknown {
  const url = new URL(
    `../../../../packages/shared/test/fixtures/${source}/${name}.json`,
    import.meta.url,
  );
  return JSON.parse(readFileSync(url, "utf8"));
}

const { drivers, teams, driverStandings, constructorStandings, ingestionRuns } = schema;

const JOL = "https://api.jolpi.ca/ergast/f1";
const fx = (name: string) => loadFixture("jolpica", name) as JsonBodyType;
const driverFx = fx("driverStandings-2024-r2") as {
  MRData: { StandingsTable: { StandingsLists: Array<{ DriverStandings: unknown[] }> } };
};
const nDrivers = driverFx.MRData.StandingsTable.StandingsLists[0]!.DriverStandings.length;
const emptyLists = { MRData: { StandingsTable: { StandingsLists: [] } } };

const server = setupServer();
const silent = { info() {}, warn() {}, error() {} };

describe("syncStandings", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  const jolpica = createUpstreamClient({
    name: "jolpica",
    baseUrl: JOL,
    limits: { perSecond: 1000 },
  });

  const routes = (driverBody: JsonBodyType = driverFx, ctorBody?: JsonBodyType) => [
    http.get(`${JOL}/2024/2/driverStandings.json`, () => HttpResponse.json(driverBody)),
    http.get(`${JOL}/2024/2/constructorStandings.json`, () =>
      HttpResponse.json(ctorBody ?? fx("constructorStandings-2024-r2")),
    ),
  ];

  beforeAll(async () => {
    testDb = await startTestDb();
    server.listen({ onUnhandledRequest: "error" });
  });
  afterAll(async () => {
    server.close();
    await testDb?.stop();
  });
  beforeEach(async () => {
    const db = testDb.db;
    await db.delete(driverStandings);
    await db.delete(constructorStandings);
    await db.delete(drivers);
    await db.delete(teams);
    await db.delete(ingestionRuns);
    server.use(...routes());
  });
  afterEach(() => server.resetHandlers());

  const run = () => syncStandings({ db: testDb.db, jolpica, log: silent }, 2024, 2);

  it("stores driver and constructor standings with P1 matching the fixture", async () => {
    const r = await run();
    expect(r).toEqual({ drivers: nDrivers, constructors: 10 });
    const rows = await testDb.db.select().from(driverStandings);
    expect(rows).toHaveLength(nDrivers);
    const p1 = rows.find((x) => x.position === 1);
    expect(p1).toMatchObject({
      season: 2024,
      round: 2,
      driverId: "max_verstappen",
      points: 51,
      wins: 2,
    });
    const c1 = (await testDb.db.select().from(constructorStandings)).find((x) => x.position === 1);
    expect(c1).toMatchObject({ teamId: "red_bull", points: 87, wins: 2 });
    expect((await testDb.db.select().from(drivers)).length).toBe(nDrivers);
  });

  it("is idempotent", async () => {
    await run();
    await run();
    expect(await testDb.db.select().from(driverStandings)).toHaveLength(nDrivers);
    expect(await testDb.db.select().from(constructorStandings)).toHaveLength(10);
  });

  it("keeps a pre-existing team colour", async () => {
    await testDb.db.insert(teams).values({ id: "red_bull", name: "Old", colour: "3671C6" });
    await run();
    const [t] = await testDb.db.select().from(teams).where(eq(teams.id, "red_bull"));
    expect(t).toMatchObject({ name: "Red Bull", colour: "3671C6" });
  });

  it("treats an empty standings list as a no-op (no delete)", async () => {
    await run();
    server.use(...routes(emptyLists, emptyLists));
    const r = await run();
    expect(r).toMatchObject({ drivers: 0, constructors: 0 });
    expect((await testDb.db.select().from(ingestionRuns)).map((run) => run.status)).toEqual([
      "succeeded",
      "incomplete",
    ]);
    expect(await testDb.db.select().from(driverStandings)).toHaveLength(nDrivers);
    expect(await testDb.db.select().from(constructorStandings)).toHaveLength(10);
  });

  it("replaces only the given round and records the run", async () => {
    await run();
    await testDb.db
      .insert(driverStandings)
      .values({ season: 2024, round: 1, driverId: "max_verstappen", position: 1, points: 25 });
    await run();
    expect(
      await testDb.db
        .select()
        .from(driverStandings)
        .where(and(eq(driverStandings.season, 2024), eq(driverStandings.round, 1))),
    ).toHaveLength(1);
    const runs = await testDb.db.select().from(ingestionRuns);
    expect(runs.every((x) => x.job === "sync:standings" && x.status === "succeeded")).toBe(true);
    expect(runs[0]!.params).toEqual({ season: 2024, round: 2 });
  });

  it("rejects a bad payload without writing and records an error run", async () => {
    server.use(...routes({ nope: true }));
    await expect(run()).rejects.toThrow();
    expect(await testDb.db.select().from(driverStandings)).toHaveLength(0);
    expect((await testDb.db.select().from(ingestionRuns))[0]!.status).toBe("failed");
  });
});
