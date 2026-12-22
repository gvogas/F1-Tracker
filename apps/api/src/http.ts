import type { FastifyReply } from "fastify";
import { z } from "zod";
import { ApiErrorDto, FIRST_SEASON } from "@slipstream/shared";
import type { Db } from "@slipstream/db";

export interface RouteDeps {
  db: Db;
  now: () => Date;
}

/** Turned into a 404 body by the app's error handler. */
export class NotFoundError extends Error {
  readonly statusCode = 404;
}

// Upper bound of a Postgres integer: anything larger is a 400, not a database error.
const pgInt = z.coerce.number().int().positive().max(2_147_483_647);

export const SessionParams = z.object({ sessionKey: pgInt });
export const SeasonParams = z.object({
  season: z.coerce.number().int().min(FIRST_SEASON).max(2100),
});
export const DriverParams = z.object({ driverId: z.string().min(1).max(100) });

export const badRequest = { 400: ApiErrorDto };
export const notFound = { 400: ApiErrorDto, 404: ApiErrorDto };

const DAY_MS = 86_400_000;
/** Results and penalties can still be corrected for a few days after a session. */
const SETTLE_MS = 7 * DAY_MS;

/** True once a session is old enough that its data will only change through a backfill. */
export const isSettled = (endsAt: Date, now: Date): boolean =>
  now.getTime() - endsAt.getTime() > SETTLE_MS;

/**
 * Settled data is cached for an hour, everything else for 30 s; both revalidate by ETag.
 * Pass `settled: false` for empty responses, which a backfill may still fill.
 */
export function cacheFor(reply: FastifyReply, settled: boolean): void {
  void reply.header(
    "cache-control",
    settled ? "public, max-age=3600, stale-while-revalidate=86400" : "public, max-age=30",
  );
}
