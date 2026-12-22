import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { failStaleRuns, runJob, type Logger } from "./runJob.js";

const { ingestionRuns } = schema;

const silent: Logger = { info() {}, warn() {}, error() {} };

describe("runJob", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;

  beforeAll(async () => {
    testDb = await startTestDb();
  });
  afterAll(async () => {
    await testDb?.stop();
  });

  const rowsFor = (job: string) =>
    testDb.db.select().from(ingestionRuns).where(eq(ingestionRuns.job, job));

  it("records a deferredUntil result as deferred, not succeeded", async () => {
    await runJob(
      testDb.db,
      "deferred-job",
      () => Promise.resolve({ deferredUntil: new Date("2024-03-02T17:30:00Z") }),
      undefined,
      silent,
    );
    const rows = await rowsFor("deferred-job");
    expect(rows[0]?.status).toBe("deferred");
  });

  it("records an incomplete result with its reason", async () => {
    await runJob(
      testDb.db,
      "incomplete-job",
      () => Promise.resolve({ incomplete: "no laps yet" }),
      undefined,
      silent,
    );
    const rows = await rowsFor("incomplete-job");
    expect(rows[0]).toMatchObject({ status: "incomplete", error: "no laps yet" });
  });

  it("fails runs left open by a dead process, but not recent or finished ones", async () => {
    const now = new Date("2024-03-02T12:00:00Z");
    const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
    await testDb.db.insert(ingestionRuns).values([
      { job: "stale-old", status: "running", startedAt: ago(3) },
      { job: "stale-recent", status: "running", startedAt: ago(1) },
      { job: "stale-done", status: "succeeded", startedAt: ago(3) },
    ]);
    expect(await failStaleRuns(testDb.db, now)).toBe(1);
    expect((await rowsFor("stale-old"))[0]).toMatchObject({ status: "failed", finishedAt: now });
    expect((await rowsFor("stale-recent"))[0]?.status).toBe("running");
    expect((await rowsFor("stale-done"))[0]?.status).toBe("succeeded");
  });

  it("records success with accumulated rows_written and params", async () => {
    const result = await runJob(
      testDb.db,
      "ok-job",
      (ctx) => {
        ctx.addRows(2);
        ctx.addRows(3);
        return Promise.resolve("done");
      },
      { sessionKey: 9 },
      silent,
    );
    expect(result).toBe("done");
    const rows = await rowsFor("ok-job");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "succeeded",
      rowsWritten: 5,
      error: null,
      params: { sessionKey: 9 },
    });
    expect(rows[0]?.finishedAt).toBeInstanceOf(Date);
  });

  it("records failure with message and first stack line, and rethrows", async () => {
    await expect(
      runJob(testDb.db, "bad-job", () => Promise.reject(new Error("boom")), undefined, silent),
    ).rejects.toThrow("boom");
    const rows = await rowsFor("bad-job");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("failed");
    expect(rows[0]?.error).toMatch(/^boom\n\s*at /);
    expect(rows[0]?.finishedAt).toBeInstanceOf(Date);
  });

  it("records message only when the Error has no stack", async () => {
    const err = new Error("nostack");
    delete err.stack;
    await expect(
      runJob(testDb.db, "nostack-job", () => Promise.reject(err), undefined, silent),
    ).rejects.toThrow("nostack");
    expect((await rowsFor("nostack-job"))[0]?.error).toBe("nostack");
  });

  it("stringifies non-Error throwables", async () => {
    await expect(
      runJob(
        testDb.db,
        "str-job",
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        () => Promise.reject("nope"),
        undefined,
        silent,
      ),
    ).rejects.toBe("nope");
    expect((await rowsFor("str-job"))[0]?.error).toBe("nope");
  });

  it("rethrows the original job error when failure bookkeeping fails", async () => {
    const broken = new Proxy(testDb.db, {
      get(target, prop, receiver) {
        if (prop === "update") {
          return () => {
            throw new Error("db down");
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const logged: string[] = [];
    const log: Logger = { ...silent, error: (msg) => void logged.push(msg) };
    await expect(
      runJob(broken, "doublefault-job", () => Promise.reject(new Error("boom")), undefined, log),
    ).rejects.toThrow("boom");
    expect(logged).toHaveLength(2);
    expect((await rowsFor("doublefault-job"))[0]?.status).toBe("running");
  });

  it("does not mark a job failed when success bookkeeping fails", async () => {
    const broken = new Proxy(testDb.db, {
      get(target, prop, receiver) {
        if (prop === "update") {
          return () => {
            throw new Error("db down");
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    await expect(
      runJob(broken, "succ-bk-job", () => Promise.resolve(1), undefined, silent),
    ).rejects.toThrow("db down");
    expect((await rowsFor("succ-bk-job"))[0]?.status).toBe("running");
  });
});
