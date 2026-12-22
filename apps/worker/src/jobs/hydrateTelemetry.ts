import { and, asc, desc, eq, exists, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import {
  OpenF1CarData,
  OpenF1Location,
  TrackTransformDto,
  chunkTimes,
  fitTrackTransform,
  liveWindowEnd,
  packChunks,
  type Point,
} from "@slipstream/shared";
import { UpstreamHttpError, type UpstreamClient } from "../upstream/client.js";
import { getOpenF1List } from "../upstream/openf1.js";
import { consoleLogger, runJob, type Logger } from "./runJob.js";

const { carChunks, circuits, laps, locationChunks, meetings, sessionEntries, sessions } = schema;

const MIN_MS = 60_000;
/** Telemetry is kept from the build-up to a few minutes after the flag. */
const BEFORE_MS = 10 * MIN_MS;
const AFTER_MS = 20 * MIN_MS;
/** A range OpenF1 finds too large is halved, down to this. */
const MIN_RANGE_MS = 5 * MIN_MS;
const FIT_ATTEMPTS = 5;
const INSERT_ROWS = 200;

export interface HydrateDeps {
  db: Db;
  openf1: UpstreamClient;
  budgetMb: number;
  now?: () => Date;
  log?: Logger;
}

export type HydrateResult =
  { bytes: number; evicted: number[] } | { deferredUntil: Date } | { skipped: string };

/** Fetches a driver's rows for a time range, splitting it when OpenF1 refuses the size. */
async function fetchRange<T>(
  openf1: UpstreamClient,
  path: string,
  schema: Parameters<typeof getOpenF1List<T>>[3],
  query: { session_key: number; driver_number: number },
  from: number,
  to: number,
): Promise<T[]> {
  try {
    return await getOpenF1List(
      openf1,
      path,
      { ...query, "date>": new Date(from).toISOString(), "date<": new Date(to).toISOString() },
      schema,
    );
  } catch (err) {
    const tooLarge = err instanceof UpstreamHttpError && [413, 422].includes(err.status);
    if (!tooLarge || to - from <= MIN_RANGE_MS) throw err;
    const middle = Math.round((from + to) / 2);
    return [
      // OpenF1's bounds are inclusive; packing drops the sample both halves may share.
      ...(await fetchRange(openf1, path, schema, query, from, middle)),
      ...(await fetchRange(openf1, path, schema, query, middle, to)),
    ];
  }
}

/** Fetches a session's GPS and car data from OpenF1 and stores it packed. */
export async function hydrateTelemetry(
  deps: HydrateDeps,
  sessionKey: number,
): Promise<HydrateResult> {
  const { db, openf1, budgetMb, now = () => new Date(), log = consoleLogger } = deps;
  const setStatus = (values: Partial<typeof sessions.$inferInsert>) =>
    db.update(sessions).set(values).where(eq(sessions.sessionKey, sessionKey));

  return runJob<HydrateResult>(
    db,
    "hydrate:telemetry",
    async (ctx) => {
      const known = await db
        .select({ starts_at: sessions.startsAt, ends_at: sessions.endsAt })
        .from(sessions);
      const deferredUntil = liveWindowEnd(now(), known);
      if (deferredUntil) return { deferredUntil };

      const [session] = await db.select().from(sessions).where(eq(sessions.sessionKey, sessionKey));
      if (!session) throw new Error(`unknown session ${sessionKey}`);
      if (session.telemetryStatus === "ready") return { skipped: "already stored" };
      const entries = await db
        .select()
        .from(sessionEntries)
        .where(eq(sessionEntries.sessionKey, sessionKey))
        .orderBy(asc(sessionEntries.driverNumber));

      await setStatus({ telemetryStatus: "hydrating" });
      try {
        if (entries.length === 0) throw new Error(`session ${sessionKey} has no entries`);
        const from = session.startsAt.getTime() - BEFORE_MS;
        const to = session.endsAt.getTime() + AFTER_MS;
        let located = 0;
        for (const { driverNumber, driverId } of entries) {
          const query = { session_key: sessionKey, driver_number: driverNumber };
          const location = await fetchRange(openf1, "/location", OpenF1Location, query, from, to);
          const car = await fetchRange(openf1, "/car_data", OpenF1CarData, query, from, to);

          // OpenF1 reports 0, 0, 0 while a car has no position.
          const fixes = location.filter((l) => l.x !== 0 || l.y !== 0 || l.z !== 0);
          const places = packChunks(
            fixes.map((l) => ({ at: Date.parse(l.date), x: l.x, y: l.y })),
            ["x", "y"],
          );
          const readings = packChunks(
            car.map((c) => ({
              at: Date.parse(c.date),
              speed: c.speed ?? 0,
              throttle: c.throttle ?? 0,
              brake: c.brake ?? 0,
              gear: c.n_gear ?? 0,
              rpm: c.rpm ?? 0,
              drs: c.drs ?? 0,
            })),
            ["speed", "throttle", "brake", "gear", "rpm", "drs"],
            ["rpm"],
          );
          located += places.length;
          await db.transaction(async (tx) => {
            for (const table of [locationChunks, carChunks]) {
              await tx
                .delete(table)
                .where(and(eq(table.sessionKey, sessionKey), eq(table.driverId, driverId)));
            }
            const key = (c: { t0: number; n: number; dt: number[] }) => ({
              sessionKey,
              driverId,
              t0: new Date(c.t0),
              n: c.n,
              dt: c.dt,
            });
            for (let i = 0; i < places.length; i += INSERT_ROWS) {
              await tx
                .insert(locationChunks)
                .values(
                  places
                    .slice(i, i + INSERT_ROWS)
                    .map((c) => ({ ...key(c), xs: c.columns.x, ys: c.columns.y })),
                );
            }
            for (let i = 0; i < readings.length; i += INSERT_ROWS) {
              await tx
                .insert(carChunks)
                .values(
                  readings.slice(i, i + INSERT_ROWS).map((c) => ({ ...key(c), ...c.columns })),
                );
            }
          });
          ctx.addRows(places.length + readings.length);
        }
        if (located === 0) throw new Error(`OpenF1 has no positions for session ${sessionKey}`);

        await fitCircuit(db, sessionKey, ctx.log);
        const bytes = await telemetryBytes(db, sessionKey);
        await setStatus({ telemetryStatus: "ready", telemetryBytes: bytes, lastAccessedAt: now() });
        const evicted = await evictTelemetry(db, budgetMb * 1_000_000, sessionKey);
        if (evicted.length > 0) ctx.log.info("telemetry evicted", { sessions: evicted });
        return { bytes, evicted };
      } catch (err) {
        await setStatus({ telemetryStatus: "failed", lastAccessedAt: now() });
        throw err;
      }
    },
    { sessionKey },
    log,
  );
}

async function telemetryBytes(db: Db, sessionKey: number): Promise<number> {
  const [row] = await db.execute<{ bytes: string }>(sql`
    select
      (select coalesce(sum(pg_column_size(c.*)), 0) from ${locationChunks} c
        where c.session_key = ${sessionKey})
      + (select coalesce(sum(pg_column_size(c.*)), 0) from ${carChunks} c
        where c.session_key = ${sessionKey}) as bytes
  `);
  return Number(row?.bytes ?? 0);
}

/**
 * Works out how OpenF1's coordinates sit on the circuit's outline, from the quickest laps of
 * this session. Done once per circuit: the track does not move.
 */
export async function fitCircuit(db: Db, sessionKey: number, log: Logger): Promise<boolean> {
  const [circuit] = await db
    .select({ id: circuits.id, outline: circuits.outline, transform: circuits.openf1Transform })
    .from(sessions)
    .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
    .innerJoin(circuits, eq(circuits.id, meetings.circuitId))
    .where(eq(sessions.sessionKey, sessionKey));
  if (!circuit?.outline || TrackTransformDto.safeParse(circuit.transform).success) return false;

  const quickest = await db
    .select()
    .from(laps)
    .where(
      and(
        eq(laps.sessionKey, sessionKey),
        eq(laps.pitOut, false),
        isNotNull(laps.startedAt),
        gt(laps.lapMs, 0),
      ),
    )
    .orderBy(asc(laps.lapMs))
    .limit(FIT_ATTEMPTS);
  for (const lap of quickest) {
    const start = lap.startedAt!.getTime();
    const end = start + lap.lapMs!;
    const chunks = await db
      .select()
      .from(locationChunks)
      .where(
        and(eq(locationChunks.sessionKey, sessionKey), eq(locationChunks.driverId, lap.driverId)),
      )
      .orderBy(asc(locationChunks.t0));
    const trace = chunks.flatMap((c) =>
      chunkTimes({ t0: c.t0.getTime(), dt: c.dt }).flatMap((at, i): Point[] =>
        at >= start && at <= end ? [[c.xs[i]!, c.ys[i]!]] : [],
      ),
    );
    const transform = fitTrackTransform(trace, circuit.outline as Point[]);
    if (transform) {
      await db
        .update(circuits)
        .set({ openf1Transform: transform })
        .where(eq(circuits.id, circuit.id));
      return true;
    }
  }
  log.warn("telemetry does not match the circuit outline", { circuit: circuit.id, sessionKey });
  return false;
}

/**
 * Deletes the least recently watched telemetry until the rest fits the budget. The session
 * just stored and the latest race, which the broadcast plays, always stay.
 */
export async function evictTelemetry(db: Db, budgetBytes: number, keep: number): Promise<number[]> {
  const stored = await db
    .select({ sessionKey: sessions.sessionKey, bytes: sessions.telemetryBytes })
    .from(sessions)
    .where(eq(sessions.telemetryStatus, "ready"))
    .orderBy(sql`${sessions.lastAccessedAt} asc nulls first`);
  const [latestRace] = await db
    .select({ sessionKey: sessions.sessionKey })
    .from(sessions)
    .where(
      and(
        eq(sessions.kind, "race"),
        exists(db.select().from(laps).where(eq(laps.sessionKey, sessions.sessionKey))),
      ),
    )
    .orderBy(desc(sessions.startsAt))
    .limit(1);

  let total = stored.reduce((sum, s) => sum + s.bytes, 0);
  const evicted: number[] = [];
  for (const { sessionKey, bytes } of stored) {
    if (total <= budgetBytes) break;
    if (sessionKey === keep || sessionKey === latestRace?.sessionKey) continue;
    await db.transaction(async (tx) => {
      await tx.delete(locationChunks).where(eq(locationChunks.sessionKey, sessionKey));
      await tx.delete(carChunks).where(eq(carChunks.sessionKey, sessionKey));
      await tx
        .update(sessions)
        .set({ telemetryStatus: "evicted", telemetryBytes: 0 })
        .where(eq(sessions.sessionKey, sessionKey));
    });
    total -= bytes;
    evicted.push(sessionKey);
  }
  return evicted;
}

/** Marks a session for hydration unless its telemetry is stored or already on the way. */
export async function requestTelemetry(db: Db, sessionKey: number): Promise<boolean> {
  const rows = await db
    .update(sessions)
    .set({ telemetryStatus: "queued" })
    .where(
      and(
        eq(sessions.sessionKey, sessionKey),
        inArray(sessions.telemetryStatus, ["none", "evicted", "failed"]),
      ),
    )
    .returning({ sessionKey: sessions.sessionKey });
  return rows.length > 0;
}
