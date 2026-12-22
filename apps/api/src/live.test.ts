import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_CHANNEL, LIVE_HELLO_CHANNEL, schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import {
  newLiveState,
  type LiveBatch,
  type LiveEvent,
  type LiveSnapshot,
} from "@slipstream/shared";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";
import { createHub, followBroadcast } from "./liveHub.js";

const state = newLiveState({
  mode: "replay",
  session: {
    sessionKey: 9472,
    kind: "race",
    name: "Race",
    meeting: { meetingKey: 1229, season: 2024, round: 1, name: "Bahrain Grand Prix" },
  },
  at: 1_000,
  drivers: [],
});
const lapCount = (current: number): LiveEvent => ({ type: "lap-count", current, total: 57 });
const batch = (seq: number, ...events: LiveEvent[]): LiveBatch => ({
  seq,
  at: seq * 1_000,
  events,
});

interface Message {
  event?: string;
  id?: string;
  data?: unknown;
  comment?: string;
}

/** Reads server-sent events off a response, one at a time. */
function reader(res: Response) {
  const stream = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  return async (): Promise<Message | null> => {
    while (!buffered.includes("\n\n")) {
      const { value, done } = await stream.read();
      if (done) return null;
      buffered += value;
    }
    const end = buffered.indexOf("\n\n");
    const lines = buffered.slice(0, end).split("\n");
    buffered = buffered.slice(end + 2);
    const message: Message = {};
    for (const line of lines) {
      const colon = line.indexOf(":");
      const [key, value] = [line.slice(0, colon), line.slice(colon + 1).trim()];
      if (key === "") message.comment = value;
      else if (key === "data") message.data = JSON.parse(value);
      else message[key as "event" | "id"] = value;
    }
    return message;
  };
}

describe("live stream", () => {
  const env = loadEnv({ DATABASE_URL: "postgres://u:p@localhost:5432/db", LOG_LEVEL: "silent" });
  let hub: ReturnType<typeof createHub>;
  let app: FastifyInstance;
  let origin: string;

  beforeEach(async () => {
    hub = createHub();
    app = buildApp({ env, db: {} as never, live: hub });
    await app.listen({ port: 0, host: "127.0.0.1" });
    origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => app.close());

  const open = async (headers: Record<string, string> = {}) => {
    const res = await fetch(`${origin}/api/live/stream`, { headers });
    return { res, next: reader(res) };
  };

  it("sends a snapshot, then every change", async () => {
    hub.accept(batch(1, { type: "reset", state }));
    const { res, next } = await open({ origin: env.WEB_ORIGIN });
    expect(res.headers.get("content-type")).toMatch("text/event-stream");
    expect(res.headers.get("access-control-allow-origin")).toBe(env.WEB_ORIGIN);
    expect(await next()).toEqual({ event: "snapshot", id: "1", data: { state } });

    hub.accept(batch(2, lapCount(2)));
    expect(await next()).toEqual({
      event: "delta",
      id: "2",
      data: { at: 2_000, events: [lapCount(2)] },
    });
  });

  it("resumes after Last-Event-ID, or starts over when that is too old", async () => {
    for (const b of [
      batch(5, { type: "reset", state }),
      batch(6, lapCount(2)),
      batch(7, lapCount(3)),
    ])
      hub.accept(b);
    const resumed = await open({ "last-event-id": "6" });
    expect(await resumed.next()).toMatchObject({ event: "delta", id: "7" });
    const upToDate = await open({ "last-event-id": "7" });
    expect(await upToDate.next()).toEqual({ comment: "resumed" });
    const tooOld = await open({ "last-event-id": "2" });
    expect(await tooOld.next()).toMatchObject({ event: "snapshot", id: "7" });
  });

  it("answers with a null state when nothing is on air", async () => {
    const res = await fetch(`${origin}/api/live/snapshot`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ seq: 0, state: null });
  });

  it("limits the streams of one address, and has no HEAD route", async () => {
    const streams = await Promise.all(Array.from({ length: 20 }, () => open()));
    expect(streams.every((s) => s.res.status === 200)).toBe(true);
    expect((await fetch(`${origin}/api/live/stream`)).status).toBe(503);
    await streams[0]!.res.body?.cancel().catch(() => undefined);
    const head = await fetch(`${origin}/api/live/stream`, { method: "HEAD" });
    expect(head.status).toBe(404);
  });

  it("closes open streams on shutdown", async () => {
    const { next } = await open();
    await next();
    await app.close();
    expect(await next()).toBeNull();
  });
});

describe("followBroadcast", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  beforeAll(async () => {
    testDb = await startTestDb();
  });
  afterAll(() => testDb?.stop());

  it("asks for the state on connecting and reads inline and stored batches in order", async () => {
    const { db, sql } = testDb;
    const hello = vi.fn();
    await sql.listen(LIVE_HELLO_CHANNEL, hello);
    const onError = vi.fn();
    const hub = createHub();
    const broadcast = await followBroadcast(hub, testDb, onError);
    await vi.waitFor(() => expect(hello).toHaveBeenCalledTimes(1));

    await db
      .insert(schema.liveBatches)
      .values({ seq: 1, batch: batch(1, { type: "reset", state }) });
    await sql.notify(LIVE_CHANNEL, JSON.stringify({ seq: 1, stored: true }));
    await sql.notify(LIVE_CHANNEL, "not json");
    await sql.notify(LIVE_CHANNEL, JSON.stringify(batch(2, lapCount(9))));
    await sql.notify(LIVE_CHANNEL, JSON.stringify(batch(2, lapCount(1))));
    await sql.notify(LIVE_CHANNEL, JSON.stringify(batch(3)));
    await vi.waitFor(() => expect(hub.snapshot().seq).toBe(3));
    const snapshot: LiveSnapshot = hub.snapshot();
    expect(snapshot.state?.lap).toEqual({ current: 9, total: 57 });
    expect(onError).toHaveBeenCalledTimes(1);

    // A batch never arrived: ask for the whole state again.
    expect(hello).toHaveBeenCalledTimes(1);
    await sql.notify(LIVE_CHANNEL, JSON.stringify(batch(5, lapCount(11))));
    await vi.waitFor(() => expect(hello).toHaveBeenCalledTimes(2));
    await broadcast.stop();
  });
});
