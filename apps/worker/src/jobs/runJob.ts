import { and, eq, lt } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";

const { ingestionRuns } = schema;

export type Logger = {
  info(msg: string, data?: object): void;
  warn(msg: string, data?: object): void;
  error(msg: string, data?: object): void;
};

export const consoleLogger: Logger = {
  info: (msg, data) => console.info(msg, ...(data ? [data] : [])),
  warn: (msg, data) => console.warn(msg, ...(data ? [data] : [])),
  error: (msg, data) => console.error(msg, ...(data ? [data] : [])),
};

export type JobContext = { addRows(n: number): void; log: Logger };

function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const frame = err.stack?.split("\n").find((line) => line.trimStart().startsWith("at "));
  return frame ? `${err.message}\n${frame.trim()}` : err.message;
}

/** Jobs that skip themselves (e.g. inside a live window) return `{ deferredUntil }`. */
export function isDeferred(result: unknown): result is { deferredUntil: Date } {
  return typeof result === "object" && result !== null && "deferredUntil" in result;
}

/** Jobs that ran cleanly but found upstream not ready return `{ incomplete: reason }`. */
export function isIncomplete(result: unknown): result is { incomplete: string } {
  return typeof result === "object" && result !== null && "incomplete" in result;
}

/** Queued jobs expire after an hour, so a run still open after this long belongs to a dead process. */
const STALE_RUN_MS = 2 * 3_600_000;

/** Closes runs left in `running` by a killed process; returns how many. */
export async function failStaleRuns(db: Db, now = new Date()): Promise<number> {
  const rows = await db
    .update(ingestionRuns)
    .set({ status: "failed", error: "abandoned: the process stopped mid-run", finishedAt: now })
    .where(
      and(
        eq(ingestionRuns.status, "running"),
        lt(ingestionRuns.startedAt, new Date(now.getTime() - STALE_RUN_MS)),
      ),
    )
    .returning({ id: ingestionRuns.id });
  return rows.length;
}

/** Runs `fn` with ingestion_runs bookkeeping; rethrows on failure. */
export async function runJob<T>(
  db: Db,
  name: string,
  fn: (ctx: JobContext) => Promise<T>,
  params?: Record<string, unknown>,
  log: Logger = consoleLogger,
): Promise<T> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({ job: name, status: "running", params: params ?? null })
    .returning({ id: ingestionRuns.id });
  if (!run) throw new Error("failed to insert ingestion_runs row");

  let rows = 0;
  let result: T;
  try {
    result = await fn({
      addRows: (n) => {
        rows += n;
      },
      log,
    });
  } catch (err) {
    const error = errorText(err);
    try {
      await db
        .update(ingestionRuns)
        .set({ status: "failed", rowsWritten: rows, error, finishedAt: new Date() })
        .where(eq(ingestionRuns.id, run.id));
    } catch (bookkeepingErr) {
      log.error(`job ${name}: failed to record failure`, { error: errorText(bookkeepingErr) });
    }
    log.error(`job ${name} failed`, { error });
    throw err;
  }

  try {
    await db
      .update(ingestionRuns)
      .set({
        status: isDeferred(result) ? "deferred" : isIncomplete(result) ? "incomplete" : "succeeded",
        rowsWritten: rows,
        // Clears "abandoned" if a run outlived failStaleRuns' cut-off after all.
        error: isIncomplete(result) ? result.incomplete : null,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
  } catch (bookkeepingErr) {
    log.error(`job ${name}: failed to record success`, { error: errorText(bookkeepingErr) });
    throw bookkeepingErr;
  }
  return result;
}
