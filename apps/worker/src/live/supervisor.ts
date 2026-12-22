import { and, desc, gte, lte } from "drizzle-orm";
import { LIVE_HELLO_CHANNEL, schema, type Db, type DbClient } from "@slipstream/db";
import { consoleLogger, type Logger } from "../jobs/runJob.js";
import { findLatestRace, runReplayBroadcast } from "./broadcast.js";
import { runLiveSession } from "./liveSession.js";
import { createPublisher } from "./publisher.js";
import { sleep } from "./sleep.js";

const { sessions } = schema;

const MIN_MS = 60_000;
const CHECK_MS = 15_000;
/** How long to show a replay before trying a feed that failed again. */
const RETRY_FEED_MS = 5 * MIN_MS;

/** The session to follow live: from 15 minutes before its start to 30 after its end. */
export async function findLiveSession(db: Db, now: Date): Promise<number | null> {
  const [row] = await db
    .select({ sessionKey: sessions.sessionKey })
    .from(sessions)
    .where(
      and(
        lte(sessions.startsAt, new Date(now.getTime() + 15 * MIN_MS)),
        gte(sessions.endsAt, new Date(now.getTime() - 30 * MIN_MS)),
      ),
    )
    .orderBy(desc(sessions.startsAt))
    .limit(1);
  return row?.sessionKey ?? null;
}

export interface LiveDeps extends Pick<DbClient, "db" | "sql"> {
  /** Null never goes live: only replays are broadcast. */
  feedUrl: string | null;
  log?: Logger;
  now?: () => Date;
  checkMs?: number;
  backoffMs?: number;
  /** Called with the race being broadcast, so its telemetry can be fetched. */
  onReplay?: (sessionKey: number) => void;
}

type Target = { mode: "live" | "replay"; sessionKey: number } | null;

/** Keeps something on air: the live session when there is one, else the latest race. */
export async function startLive(deps: LiveDeps): Promise<{ stop(): Promise<void> }> {
  const { db, sql, feedUrl, now = () => new Date(), checkMs = CHECK_MS } = deps;
  const log = deps.log ?? consoleLogger;
  const publisher = createPublisher({ db, sql }, log);
  const announce = () => void publisher.announce();
  // Also on (re)connecting: an API that got back first asked while nobody was listening.
  const hello = await sql.listen(LIVE_HELLO_CHANNEL, announce, announce);

  const stopping = new AbortController();
  let current: { target: Target; stop: AbortController; done: Promise<void> } | null = null;
  let feedDownUntil = 0;

  async function choose(): Promise<Target> {
    const at = now();
    if (feedUrl !== null && at.getTime() >= feedDownUntil) {
      const live = await findLiveSession(db, at);
      if (live !== null) return { mode: "live", sessionKey: live };
    }
    const race = await findLatestRace(db, at);
    return race === null ? null : { mode: "replay", sessionKey: race };
  }

  function run(target: Target): typeof current {
    if (target === null) return null;
    const stop = new AbortController();
    const { mode, sessionKey } = target;
    log.info(`live: ${mode === "live" ? "live session" : "replay"} on air`, { sessionKey });
    const task = async () => {
      if (mode === "replay") {
        deps.onReplay?.(sessionKey);
        await runReplayBroadcast({ db, publisher, signal: stop.signal }, sessionKey);
      } else {
        const outcome = await runLiveSession(
          {
            db,
            publisher,
            url: feedUrl!,
            signal: stop.signal,
            log,
            ...(deps.backoffMs === undefined ? {} : { backoffMs: deps.backoffMs }),
          },
          sessionKey,
        );
        if (outcome === "failed") feedDownUntil = now().getTime() + RETRY_FEED_MS;
      }
    };
    const entry = {
      target,
      stop,
      done: task()
        .catch((err: unknown) => {
          log.error(`live: ${mode} stopped`, { sessionKey, error: String(err) });
        })
        .then(() => {
          // Ended by itself: the next check starts whatever should be on air now.
          if (current === entry) current = null;
        }),
    };
    return entry;
  }

  const loop = (async () => {
    while (!stopping.signal.aborted) {
      try {
        const target = await choose();
        const running = current?.target ?? null;
        if (target?.mode !== running?.mode || target?.sessionKey !== running?.sessionKey) {
          current?.stop.abort();
          await current?.done;
          current = run(target);
        }
      } catch (err) {
        log.error("live: could not choose what to show", { error: String(err) });
      }
      await sleep(checkMs, stopping.signal);
    }
    current?.stop.abort();
    await current?.done;
  })();

  return {
    async stop() {
      stopping.abort();
      await loop;
      await hello.unlisten();
    },
  };
}
