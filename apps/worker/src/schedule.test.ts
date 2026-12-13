import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import {
  enqueuePostSessionJobs,
  ensureQueues,
  planPostSessionJobs,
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
  });

  async function seedMeeting(meetingKey: number, dateStart: Date) {
    await testDb.db
      .insert(schema.meetings)
      .values({ meetingKey, season: 2024, round: meetingKey, name: `M${meetingKey}`, dateStart });
  }

  it("enqueues only future sessions with singleton keys and startAfter", async () => {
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
        mk(10, "practice", new Date(now.getTime() - H)),
        mk(11, "practice", new Date(now.getTime() + 2 * H)),
        mk(12, "race", new Date(now.getTime() + 26 * H)),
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
    expect(n).toBe(3);
    expect(sent.map((s) => s.options.singletonKey).sort()).toEqual([
      "sync:session-light:11",
      "sync:session-light:12",
      "sync:standings:12",
    ]);
    const light11 = sent.find((s) => s.options.singletonKey === "sync:session-light:11");
    expect(light11?.data).toEqual({ sessionKey: 11 });
    expect(light11?.options.startAfter).toEqual(new Date(now.getTime() + 2 * H + 45 * 60_000));
  });

  it("selects meetings starting within the next 7 days", async () => {
    const d = 24 * H;
    await seedMeeting(1, new Date(now.getTime() - d));
    await seedMeeting(2, new Date(now.getTime() + 3 * d));
    await seedMeeting(3, new Date(now.getTime() + 7 * d));
    await seedMeeting(4, new Date(now.getTime() + 8 * d));
    expect(await selectForecastMeetings(testDb.db, now)).toEqual([2, 3]);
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
