import { eq } from "drizzle-orm";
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
        status: isDeferred(result) ? "deferred" : "succeeded",
        rowsWritten: rows,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
  } catch (bookkeepingErr) {
    log.error(`job ${name}: failed to record success`, { error: errorText(bookkeepingErr) });
    throw bookkeepingErr;
  }
  return result;
}
