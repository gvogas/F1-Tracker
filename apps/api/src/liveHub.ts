import { eq } from "drizzle-orm";
import { LIVE_CHANNEL, LIVE_HELLO_CHANNEL, schema, type DbClient } from "@slipstream/db";
import {
  LiveBatchDto,
  liveReducer,
  type LiveBatch,
  type LiveSnapshot,
  type LiveState,
} from "@slipstream/shared";

const { liveBatches } = schema;

/** Batches kept for reconnecting clients: about five minutes at two a second. */
const KEEP_BATCHES = 600;

export type LiveListener = (batch: LiveBatch) => void;

export interface LiveHub {
  snapshot(): LiveSnapshot;
  /** What a client that last saw `seq` missed, or null when it needs a snapshot instead. */
  since(seq: number): LiveBatch[] | null;
  subscribe(listener: LiveListener): () => void;
}

/** Folds batches into the current state and passes them on. */
export function createHub(): LiveHub & { accept(batch: LiveBatch): void } {
  let state: LiveState | null = null;
  let seq = 0;
  let recent: LiveBatch[] = [];
  const listeners = new Set<LiveListener>();

  return {
    accept(batch) {
      // Batches arrive in order; anything older was already covered by a snapshot.
      if (batch.seq <= seq) return;
      seq = batch.seq;
      state = liveReducer(state, batch);
      recent.push(batch);
      if (recent.length > KEEP_BATCHES) recent = recent.slice(-KEEP_BATCHES);
      for (const listener of listeners) listener(batch);
    },
    snapshot: () => ({ seq, state }),
    since(last) {
      if (last === seq) return [];
      const index = recent.findIndex((b) => b.seq === last);
      return index === -1 ? null : recent.slice(index + 1);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * Feeds a hub from the worker's broadcast, on one database connection for any number of
 * clients. Every (re)connection, and every gap in the numbering, asks the worker for the whole
 * state, so nothing missed meanwhile matters.
 */
export async function followBroadcast(
  hub: ReturnType<typeof createHub>,
  { db, sql }: Pick<DbClient, "db" | "sql">,
  onError: (err: unknown) => void,
): Promise<{ stop(): Promise<void> }> {
  async function read(payload: string): Promise<LiveBatch | null> {
    const message = JSON.parse(payload) as { seq: number; stored?: true };
    if (!message.stored) return LiveBatchDto.parse(message);
    const [row] = await db.select().from(liveBatches).where(eq(liveBatches.seq, message.seq));
    return row ? LiveBatchDto.parse(row.batch) : null;
  }

  const hello = () => void sql.notify(LIVE_HELLO_CHANNEL, "").catch(onError);
  const take = (batch: LiveBatch) => {
    const { seq } = hub.snapshot();
    const whole = batch.events.some((e) => e.type === "reset");
    if (seq > 0 && batch.seq > seq + 1 && !whole) hello();
    hub.accept(batch);
  };

  // Stored batches take a query to read, so handle notifications strictly one at a time.
  let tail: Promise<void> = Promise.resolve();
  const subscription = await sql.listen(
    LIVE_CHANNEL,
    (payload) => {
      tail = tail
        .then(() => read(payload))
        .then((batch) => {
          if (batch) take(batch);
        })
        .catch(onError);
    },
    hello,
  );

  return { stop: () => subscription.unlisten() };
}
