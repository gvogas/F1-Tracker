import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { runJob, type Logger } from "./runJob.js";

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
});
