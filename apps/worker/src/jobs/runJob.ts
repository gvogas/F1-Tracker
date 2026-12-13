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
  try {
    const result = await fn({
      addRows: (n) => {
        rows += n;
      },
      log,
    });
    await db
      .update(ingestionRuns)
      .set({ status: "succeeded", rowsWritten: rows, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    return result;
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: "failed", rowsWritten: rows, error: errorText(err), finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    log.error(`job ${name} failed`, { error: errorText(err) });
    throw err;
  }
}
