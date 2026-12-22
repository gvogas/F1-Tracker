import { pathToFileURL } from "node:url";
import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { createDb, schema, type Db } from "@slipstream/db";
import { loadWorkerEnv } from "./env.js";
import { failStaleRuns, isDeferred, isIncomplete } from "./jobs/runJob.js";
import { syncCalendar } from "./jobs/syncCalendar.js";
import { syncSessionLight } from "./jobs/syncSessionLight.js";
import { syncStandings } from "./jobs/syncStandings.js";
import { createClients } from "./upstream/clients.js";
import { memoizeClient } from "./upstream/memo.js";

const { sessions, meetings, ingestionRuns } = schema;

export interface BackfillArgs {
  from: number;
  to: number;
  force: boolean;
}

export const USAGE = "Usage: backfill --from <year> [--to <year>] [--force]";

export class BackfillArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${USAGE}`);
    this.name = "BackfillArgsError";
  }
}

export function parseBackfillArgs(argv: string[]): BackfillArgs {
  let from: number | undefined;
  let to: number | undefined;
  let force = false;
  const intArg = (flag: string, value: string | undefined): number => {
    if (value === undefined || !/^\d+$/.test(value)) {
      throw new BackfillArgsError(`${flag} must be an integer year (got ${value ?? "nothing"})`);
    }
    return Number(value);
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--from") from = intArg(arg, argv[++i]);
    else if (arg === "--to") to = intArg(arg, argv[++i]);
    else if (arg === "--force") force = true;
    else throw new BackfillArgsError(`unknown argument ${arg}`);
  }
  if (from === undefined) throw new BackfillArgsError("--from is required");
  const end = to ?? from;
  if (from > end) throw new BackfillArgsError("--from must be <= --to");
  return { from, to: end, force };
}

/** True when the latest run of `job` with exactly these params succeeded (and not forced). */
export async function shouldSkip(
  db: Db,
  job: string,
  params: Record<string, unknown>,
  force: boolean,
): Promise<boolean> {
  if (force) return false;
  const [latest] = await db
    .select({ status: ingestionRuns.status })
    .from(ingestionRuns)
    .where(
      and(
        eq(ingestionRuns.job, job),
        sql`${ingestionRuns.params} = ${JSON.stringify(params)}::jsonb`,
      ),
    )
    .orderBy(desc(ingestionRuns.startedAt), desc(ingestionRuns.id))
    .limit(1);
  return latest?.status === "succeeded";
}

async function main(): Promise<void> {
  let args: BackfillArgs;
  try {
    args = parseBackfillArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof BackfillArgsError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const env = loadWorkerEnv(process.env);
  const client = createDb(env.DATABASE_URL);
  const { db } = client;
  const { openf1, jolpica: rawJolpica } = createClients(env);
  // One memo for the whole run: season drivers/constructors and round results repeat per session.
  const jolpica = memoizeClient(rawJolpica);
  const deps = { db, openf1, jolpica };

  const tally = { done: 0, skipped: 0, deferred: 0, incomplete: 0, failed: 0 };
  const record = (result: unknown): void => {
    if (isDeferred(result)) tally.deferred++;
    else if (isIncomplete(result)) tally.incomplete++;
    else tally.done++;
  };
  const step = async (
    label: string,
    job: string,
    params: Record<string, unknown>,
    fn: () => Promise<unknown>,
  ): Promise<void> => {
    if (await shouldSkip(db, job, params, args.force)) {
      tally.skipped++;
      console.log(`skip ${label}`);
      return;
    }
    console.log(`run  ${label}`);
    try {
      record(await fn());
    } catch (err) {
      tally.failed++;
      console.error(`FAIL ${label}:`, err instanceof Error ? err.message : err);
    }
  };

  try {
    await failStaleRuns(db);
    for (let season = args.from; season <= args.to; season++) {
      console.log(`== season ${season}`);
      try {
        record(await syncCalendar(deps, season));
      } catch (err) {
        tally.failed++;
        console.error(`FAIL calendar ${season}:`, err instanceof Error ? err.message : err);
        continue;
      }
      const now = new Date();
      const past = await db
        .select({ sessionKey: sessions.sessionKey, kind: sessions.kind, round: meetings.round })
        .from(sessions)
        .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
        .where(and(eq(meetings.season, season), lt(sessions.endsAt, now)))
        .orderBy(asc(sessions.startsAt));
      for (const s of past) {
        await step(
          `session-light ${season} #${s.sessionKey}`,
          "sync:session-light",
          { sessionKey: s.sessionKey },
          () => syncSessionLight(deps, s.sessionKey),
        );
      }
      const rounds = [
        ...new Set(past.filter((s) => s.kind === "race" && s.round !== null).map((s) => s.round!)),
      ].sort((a, b) => a - b);
      for (const round of rounds) {
        await step(`standings ${season} r${round}`, "sync:standings", { season, round }, () =>
          syncStandings(deps, season, round),
        );
      }
    }
  } finally {
    await client.close();
  }
  console.log(
    `backfill finished: ${tally.done} done, ${tally.skipped} skipped, ${tally.deferred} deferred, ${tally.incomplete} incomplete, ${tally.failed} failed`,
  );
  if (tally.failed > 0) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
