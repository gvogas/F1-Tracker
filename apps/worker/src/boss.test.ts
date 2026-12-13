import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDb } from "@slipstream/db/testing";
import { startBoss } from "./boss.js";

describe("startBoss", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  let boss: PgBoss;

  beforeAll(async () => {
    testDb = await startTestDb();
    boss = await startBoss(testDb.url);
  });

  afterAll(async () => {
    await boss?.stop({ graceful: false });
    await testDb?.stop();
  });

  it("starts and accepts jobs", async () => {
    await boss.createQueue("noop");
    const id = await boss.send("noop", {});
    expect(typeof id).toBe("string");
  });
});
