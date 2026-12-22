import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import { BackfillArgsError, parseBackfillArgs, shouldSkip } from "./backfill.js";

describe("parseBackfillArgs", () => {
  it("defaults --to to --from", () => {
    expect(parseBackfillArgs(["--from", "2024"])).toEqual({ from: 2024, to: 2024, force: false });
  });
  it("parses range and --force", () => {
    expect(parseBackfillArgs(["--from", "2023", "--to", "2025", "--force"])).toEqual({
      from: 2023,
      to: 2025,
      force: true,
    });
  });
  it("rejects missing, non-integer and inverted ranges", () => {
    expect(() => parseBackfillArgs([])).toThrow(BackfillArgsError);
    expect(() => parseBackfillArgs(["--from", "abc"])).toThrow(BackfillArgsError);
    expect(() => parseBackfillArgs(["--from", "2024.5"])).toThrow(BackfillArgsError);
    expect(() => parseBackfillArgs(["--from", "2025", "--to", "2024"])).toThrow(/<=/);
    expect(() => parseBackfillArgs(["--from", "2024", "--bogus"])).toThrow(BackfillArgsError);
  });
});

describe("shouldSkip", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  beforeAll(async () => {
    testDb = await startTestDb();
  });
  afterAll(async () => {
    await testDb?.stop();
  });
  beforeEach(async () => {
    await testDb.db.delete(schema.ingestionRuns);
  });

  const run = (
    job: string,
    params: object,
    status: "succeeded" | "failed" | "deferred" | "incomplete",
    startedAt: Date,
  ) => testDb.db.insert(schema.ingestionRuns).values({ job, params, status, startedAt });

  it("skips only when the latest matching run succeeded", async () => {
    const t = (n: number) => new Date(Date.UTC(2024, 0, n));
    await run("sync:session-light", { sessionKey: 1 }, "succeeded", t(1));
    await run("sync:session-light", { sessionKey: 2 }, "failed", t(1));
    await run("sync:session-light", { sessionKey: 3 }, "succeeded", t(1));
    await run("sync:session-light", { sessionKey: 3 }, "failed", t(2));
    await run("sync:session-light", { sessionKey: 5 }, "deferred", t(1));
    await run("sync:session-light", { sessionKey: 6 }, "incomplete", t(1));
    await run("sync:standings", { season: 2024, round: 1 }, "succeeded", t(1));

    const skip = (job: string, params: Record<string, unknown>, force = false) =>
      shouldSkip(testDb.db, job, params, force);
    expect(await skip("sync:session-light", { sessionKey: 1 })).toBe(true);
    expect(await skip("sync:session-light", { sessionKey: 2 })).toBe(false);
    expect(await skip("sync:session-light", { sessionKey: 3 })).toBe(false);
    expect(await skip("sync:session-light", { sessionKey: 4 })).toBe(false);
    expect(await skip("sync:session-light", { sessionKey: 5 })).toBe(false);
    expect(await skip("sync:session-light", { sessionKey: 6 })).toBe(false);
    expect(await skip("sync:session-light", { sessionKey: 1 }, true)).toBe(false);
    expect(await skip("sync:standings", { season: 2024, round: 1 })).toBe(true);
    expect(await skip("sync:standings", { season: 2024, round: 2 })).toBe(false);
  });
});
