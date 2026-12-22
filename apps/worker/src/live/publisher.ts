import { lt } from "drizzle-orm";
import { LIVE_CHANNEL, schema, type DbClient } from "@slipstream/db";
import { liveReducer, type LiveBatch, type LiveEvent, type LiveState } from "@slipstream/shared";
import type { Logger } from "../jobs/runJob.js";

const { liveBatches } = schema;

/** Postgres rejects payloads of 8000 bytes or more. */
const MAX_PAYLOAD_BYTES = 7_900;
const KEEP_MS = 5 * 60_000;

export interface Publisher {
  /** The state every listener that saw all batches also has. */
  readonly state: LiveState | null;
  publish(at: number, events: LiveEvent[]): Promise<void>;
  /** Sends the whole state again, for an API that has just started. */
  announce(): Promise<void>;
}

export function createPublisher({ db, sql }: Pick<DbClient, "db" | "sql">, log: Logger): Publisher {
  let state: LiveState | null = null;
  // Set when a batch was lost: listeners need the whole state, not the next change to it.
  let lost = false;
  let tail: Promise<void> = Promise.resolve();

  async function send(at: number, events: LiveEvent[]): Promise<void> {
    const [row] = await sql<[{ seq: string }]>`select nextval('live_seq') as seq`;
    const seq = Number(row.seq);
    const batch: LiveBatch = { seq, at, events };
    const payload = JSON.stringify(batch);
    if (Buffer.byteLength(payload) <= MAX_PAYLOAD_BYTES) {
      await sql.notify(LIVE_CHANNEL, payload);
      return;
    }
    await db.insert(liveBatches).values({ seq, batch });
    await sql.notify(LIVE_CHANNEL, JSON.stringify({ seq, stored: true }));
    await db.delete(liveBatches).where(lt(liveBatches.createdAt, new Date(Date.now() - KEEP_MS)));
  }

  /** One batch at a time, so they arrive in the order they were published. */
  function enqueue(build: () => { at: number; events: LiveEvent[] } | null): Promise<void> {
    tail = tail.then(async () => {
      const batch = build();
      if (!batch) return;
      try {
        await send(batch.at, batch.events);
        lost = false;
      } catch (err) {
        lost = true;
        log.error("live: could not publish a batch", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
    return tail;
  }

  const whole = () => state && { at: state.at, events: [{ type: "reset" as const, state }] };

  return {
    get state() {
      return state;
    },
    publish(at, events) {
      state = liveReducer(state, { at, events });
      return enqueue(() => (lost ? whole() : { at, events }));
    },
    announce: () => enqueue(whole),
  };
}
