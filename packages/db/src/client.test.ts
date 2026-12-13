import { afterAll, beforeAll, expect, it } from "vitest";
import { startTestDb, type TestDb } from "./testing.js";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

it("connects to a fresh postgres container", async () => {
  const rows = await t.sql`select 1 as x`;
  expect([...rows]).toEqual([{ x: 1 }]);
});
