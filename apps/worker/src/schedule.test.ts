import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import {
  enqueuePostSessionJobs,
  ensureQueues,
  planPostSessionJobs,
  requeueDeferred,
  selectForecastMeetings,
  type JobSender,
} from "./schedule.js";

describe("planPostSessionJobs", () => {
  it("plans session-light and standings for a race", () => {
    const plan = planPostSessionJobs({
      sessionKey: 9001,
      kind: "race",
      endsAt: new Date("2024-03-02T17:00:00Z"),
    });
    expect(plan).toEqual([
      {
        name: "sync:session-light",
        data: { sessionKey: 9001 },
        startAfter: new Date("2024-03-02T17:45:00Z"),
      },
      {
        name: "sync:standings",
        data: { sessionKey: 9001 },
        startAfter: new Date("2024-03-02T18:15:00Z"),
      },
    ]);
  });

  it("plans only session-light for practice and sprint", () => {
    for (const kind of ["practice", "sprint"] as const) {
      const plan = planPostSessionJobs({
        sessionKey: 1,
        kind,
        endsAt: new Date("2024-03-01T12:00:00Z"),
      });
      expect(plan.map((p) => p.name)).toEqual(["sync:session-light"]);
    }
  });
});

describe("db-backed scheduling helpers", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  const now = new Date("2024-03-01T12:00:00Z");
  const H = 3_600_000;

  beforeAll(async () => {
    testDb = await startTestDb();
  });
  afterAll(async () => {
    await testDb?.stop();
  });
  beforeEach(async () => {
    await testDb.db.delete(schema.sessions);
    await testDb.db.delete(schema.meetings);
    await testDb.db.delete(schema.circuits);
  });

  async function seedMeeting(
    meetingKey: number,
    dateStart: Date,
    opts: { circuit?: boolean; endsAt?: Date } = {},
  ) {
    const { circuit = true, endsAt } = opts;
    if (circuit) {
      await testDb.db
        .insert(schema.circuits)
        .values({ id: "c1", name: "C1", lat: 1, lng: 2 })
        .onConflictDoNothing();
    }
    await testDb.db.insert(schema.meetings).values({
      meetingKey,
      season: 2024,
      round: meetingKey,
      name: `M${meetingKey}`,
      dateStart,
      circuitId: circuit ? "c1" : null,
    });
    if (endsAt) {
      await testDb.db.insert(schema.sessions).values({
        sessionKey: meetingKey * 100,
        meetingKey,
        kind: "race",
        name: "Race",
        startsAt: new Date(endsAt.getTime() - 2 * H),
        endsAt,
      });
    }
  }

  it("enqueues future and recently missed sessions with singleton keys and startAfter", async () => {
    await seedMeeting(1, now);
    const mk = (sessionKey: number, kind: "race" | "practice", endsAt: Date) => ({
      sessionKey,
      meetingKey: 1,
      kind,
      name: kind,
      startsAt: new Date(endsAt.getTime() - 2 * H),
      endsAt,
    });
    await testDb.db
      .insert(schema.sessions)
      .values([
        mk(8, "practice", new Date(now.getTime() - 80 * H)),
        mk(9, "practice", new Date(now.getTime() - 5 * H)),
        mk(10, "practice", new Date(now.getTime() - H)),
        mk(11, "practice", new Date(now.getTime() + 2 * H)),
        mk(12, "race", new Date(now.getTime() + 26 * H)),
      ]);
    await testDb.db.insert(schema.ingestionRuns).values([
      { job: "sync:session-light", status: "succeeded", params: { sessionKey: 9 } },
      { job: "sync:session-light", status: "incomplete", params: { sessionKey: 10 } },
    ]);
    const sent: Array<{
      name: string;
      data: object;
      options: { startAfter: Date; singletonKey: string };
    }> = [];
    const sender: JobSender = {
      send: (name, data, options) => {
        sent.push({ name, data, options });
        return Promise.resolve(null);
      },
    };
    const n = await enqueuePostSessionJobs(testDb.db, sender, now);
    expect(n).toBe(4);
    expect(sent.map((s) => s.options.singletonKey).sort()).toEqual([
      "sync:session-light:10",
      "sync:session-light:11",
      "sync:session-light:12",
      "sync:standings:12",
    ]);
    const light11 = sent.find((s) => s.options.singletonKey === "sync:session-light:11");
    expect(light11?.data).toEqual({ sessionKey: 11 });
    expect(light11?.options.startAfter).toEqual(new Date(now.getTime() + 2 * H + 45 * 60_000));
  });

  it("selects upcoming and in-progress meetings with coordinates, not finished or testing ones", async () => {
    const d = 24 * H;
    const at = (days: number) => new Date(now.getTime() + days * d);
    await seedMeeting(1, at(-5), { endsAt: at(-3) }); // finished
    await seedMeeting(2, at(3), { endsAt: at(5) }); // upcoming
    await seedMeeting(3, at(7), { endsAt: at(9) }); // exactly 7d out
    await seedMeeting(4, at(8), { endsAt: at(10) }); // too far
    await seedMeeting(5, at(-1), { endsAt: new Date(now.getTime() + H) }); // in progress
    await seedMeeting(6, at(2), { endsAt: at(4), circuit: false }); // testing, no circuit
    await seedMeeting(7, at(2)); // no sessions
    expect(await selectForecastMeetings(testDb.db, now)).toEqual([5, 2, 3]);
  });
});

describe("ensureQueues", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  let boss: PgBoss;
  beforeAll(async () => {
    testDb = await startTestDb();
    boss = new PgBoss({ connectionString: testDb.url, schema: "pgboss" });
    await boss.start();
  });
  afterAll(async () => {
    await boss?.stop({ graceful: false });
    await testDb?.stop();
  });

  it("applies retry and expiry options, standings with a long retry window", async () => {
    await ensureQueues(boss);
    for (const q of ["sync.calendar", "sync.forecasts", "sync.session-light"]) {
      expect(await boss.getQueue(q)).toMatchObject({
        retryDelay: 300,
        retryBackoff: true,
        expireInSeconds: 3600,
      });
    }
    expect(await boss.getQueue("sync.session-light")).toMatchObject({ retryLimit: 14 });
    expect(await boss.getQueue("sync.standings")).toMatchObject({
      retryLimit: 12,
      retryDelay: 1800,
      retryBackoff: true,
      expireInSeconds: 3600,
    });
  });

  it("requeueDeferred re-sends an active job after deferredUntil with the same singleton key", async () => {
    await ensureQueues(boss);
    const key = "sync:session-light:42";
    await boss.send("sync.session-light", { sessionKey: 42 }, { singletonKey: key });
    const [active] = await boss.fetch("sync.session-light");
    expect(active).toBeDefined();
    const until = new Date(Date.now() + 2 * 3_600_000);
    const sent = await requeueDeferred(boss, "sync:session-light", { sessionKey: 42 }, key, {
      deferredUntil: until,
    });
    expect(sent).toBe(true);
    const rows = await testDb.db.execute(
      sql`select state, start_after from pgboss.job where name = 'sync.session-light' and singleton_key = ${key} and state = 'created'`,
    );
    expect(rows).toHaveLength(1);
    expect(new Date((rows[0] as { start_after: string }).start_after).getTime()).toBe(
      until.getTime(),
    );
    // Non-deferred results are not re-sent.
    expect(await requeueDeferred(boss, "sync:session-light", {}, key, { laps: 1 })).toBe(false);
  });

  it("dedupes post-session jobs by singletonKey, even on a pre-existing standard queue", async () => {
    await boss.createQueue("sync.session-light"); // legacy: standard policy
    await ensureQueues(boss);
    expect((await boss.getQueue("sync.session-light"))?.policy).toBe("short");
    const opts = {
      startAfter: new Date(Date.now() + 3_600_000),
      singletonKey: "sync:session-light:7",
    };
    const first = await boss.send("sync.session-light", { sessionKey: 7 }, opts);
    const second = await boss.send("sync.session-light", { sessionKey: 7 }, opts);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    await ensureQueues(boss); // idempotent
  });
});
