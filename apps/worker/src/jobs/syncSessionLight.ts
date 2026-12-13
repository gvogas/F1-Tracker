import { eq, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { schema, type Db } from "@slipstream/db";
import {
  JolpicaConstructors,
  JolpicaDrivers,
  JolpicaResults,
  JolpicaSprintResults,
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Pit,
  OpenF1RaceControl,
  OpenF1Stint,
  OpenF1Weather,
  liveWindowEnd,
  resolveEntries,
} from "@slipstream/shared";
import type { UpstreamClient } from "../upstream/client.js";
import { consoleLogger, runJob, type Logger } from "./runJob.js";
import {
  mapLaps,
  mapPits,
  mapRaceControl,
  mapResults,
  mapSamples,
  mapStints,
  mapWeather,
  teamColours,
} from "./sessionLight/mappers.js";

const {
  drivers,
  teams,
  meetings,
  sessions,
  sessionEntries,
  unresolvedEntries,
  laps,
  stints,
  pitStops,
  timingSamples,
  raceControl,
  weather,
  results,
} = schema;

export interface SyncSessionLightDeps {
  db: Db;
  openf1: UpstreamClient;
  jolpica: UpstreamClient;
  now?: () => Date;
  log?: Logger;
}

export interface SessionLightCounts {
  laps: number;
  stints: number;
  pits: number;
  samples: number;
  raceControl: number;
  weather: number;
  results: number;
  /** Distinct OpenF1 driver numbers the resolver could not match (their rows are skipped). */
  unresolved: number;
}

export type SyncSessionLightResult = SessionLightCounts | { deferredUntil: Date };

const ZERO: SessionLightCounts = {
  laps: 0,
  stints: 0,
  pits: 0,
  samples: 0,
  raceControl: 0,
  weather: 0,
  results: 0,
  unresolved: 0,
};
// Postgres allows 65535 bind parameters per statement; the widest table here has 9 columns.
const CHUNK = 5000;

export async function syncSessionLight(
  deps: SyncSessionLightDeps,
  sessionKey: number,
): Promise<SyncSessionLightResult> {
  const { db, openf1, jolpica, now = () => new Date(), log = consoleLogger } = deps;

  return runJob(
    db,
    "sync:session-light",
    async (ctx) => {
      const known = await db
        .select({ starts_at: sessions.startsAt, ends_at: sessions.endsAt })
        .from(sessions);
      const deferredUntil = liveWindowEnd(now(), known);
      if (deferredUntil) {
        ctx.log.info("sync:session-light deferred: live window", { deferredUntil });
        return { deferredUntil };
      }

      const [session] = await db
        .select({ kind: sessions.kind, season: meetings.season, round: meetings.round })
        .from(sessions)
        .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
        .where(eq(sessions.sessionKey, sessionKey));
      if (!session) throw new Error(`unknown session ${sessionKey}`);
      const { kind, season, round } = session;
      if (round === null) {
        ctx.log.info("sync:session-light skipped: meeting has no round", { sessionKey });
        return { ...ZERO };
      }

      // ---- Fetch everything before opening the transaction.
      const q = { session_key: sessionKey };
      const of1Drivers = await openf1.get("/drivers", q, OpenF1Driver);
      const lapRows = await openf1.get("/laps", q, OpenF1Lap);
      const stintRows = await openf1.get("/stints", q, OpenF1Stint);
      const pitRows = await openf1.get("/pit", q, OpenF1Pit);
      const intervalRows = await openf1.get("/intervals", q, OpenF1Interval);
      const rcRows = await openf1.get("/race_control", q, OpenF1RaceControl);
      const weatherRows = await openf1.get("/weather", q, OpenF1Weather);

      const seasonQ = { limit: 100 };
      const jolDrivers = await jolpica.get(`/${season}/drivers.json`, seasonQ, JolpicaDrivers);
      const jolTeams = await jolpica.get(
        `/${season}/constructors.json`,
        seasonQ,
        JolpicaConstructors,
      );

      const fetchRaceResults = (r: number) =>
        jolpica.get(`/${season}/${r}/results.json`, seasonQ, JolpicaResults);
      // Resolver input: this round's results, else walk back to the latest non-empty round.
      let thisRound: ReturnType<typeof mapResults> | null = null;
      let resolverRaces: Awaited<ReturnType<typeof fetchRaceResults>> = [];
      for (let r = round; r >= 1 && resolverRaces.length === 0; r--) {
        resolverRaces = await fetchRaceResults(r);
        if (r === round) thisRound = mapResults(resolverRaces, sessionKey);
      }

      let resultRows: ReturnType<typeof mapResults> = [];
      if (kind === "race") resultRows = thisRound ?? [];
      else if (kind === "sprint") {
        const sprint = await jolpica.get(
          `/${season}/${round}/sprint.json`,
          seasonQ,
          JolpicaSprintResults,
        );
        resultRows = mapResults(sprint, sessionKey);
      }

      const { resolved, unresolved } = resolveEntries({
        openf1: of1Drivers.map((d) => ({
          driver_number: d.driver_number,
          last_name: d.last_name ?? "",
          team_name: d.team_name ?? "",
        })),
        jolpica: resolverRaces.flatMap((race) =>
          race.Results.map((r) => ({
            driverId: r.Driver.driverId,
            permanentNumber: r.Driver.permanentNumber,
            familyName: r.Driver.familyName,
            constructorId: r.Constructor.constructorId,
            number: r.number,
          })),
        ),
      });
      const byNumber = new Map(resolved.map((e) => [e.driver_number, e]));
      const driverIdOf = (n: number) => byNumber.get(n)?.driver_id;
      const colours = teamColours(of1Drivers, (n) => byNumber.get(n)?.team_id);

      const lapsOut = mapLaps(lapRows, driverIdOf, sessionKey);
      const stintsOut = mapStints(stintRows, driverIdOf, sessionKey);
      const pitsOut = mapPits(pitRows, driverIdOf, sessionKey);
      const samplesOut = mapSamples(intervalRows, driverIdOf, sessionKey);
      const rcOut = mapRaceControl(rcRows, sessionKey);
      const weatherOut = mapWeather(weatherRows, sessionKey);

      const driverValues = jolDrivers.map((d) => ({
        id: d.driverId,
        code: d.code ?? null,
        firstName: d.givenName,
        lastName: d.familyName,
        nationality: d.nationality ?? null,
      }));
      const teamValues = jolTeams.map((t) => ({
        id: t.constructorId,
        name: t.name,
        colour: colours.get(t.constructorId) ?? null,
      }));

      await db.transaction(async (tx) => {
        const insertChunks = async <T extends object>(
          insert: (rows: T[]) => PromiseLike<unknown>,
          rows: T[],
        ) => {
          for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
        };
        if (driverValues.length > 0) {
          await tx
            .insert(drivers)
            .values(driverValues)
            .onConflictDoUpdate({
              target: drivers.id,
              set: {
                code: sql`excluded.code`,
                firstName: sql`excluded.first_name`,
                lastName: sql`excluded.last_name`,
                nationality: sql`excluded.nationality`,
              },
            });
        }
        if (teamValues.length > 0) {
          await tx
            .insert(teams)
            .values(teamValues)
            .onConflictDoUpdate({
              target: teams.id,
              set: {
                name: sql`excluded.name`,
                colour: sql`coalesce(excluded.colour, ${teams.colour})`,
              },
            });
        }
        if (of1Drivers.length > 0) {
          await tx.delete(sessionEntries).where(eq(sessionEntries.sessionKey, sessionKey));
          await tx.delete(unresolvedEntries).where(eq(unresolvedEntries.sessionKey, sessionKey));
          if (resolved.length > 0) {
            await tx.insert(sessionEntries).values(
              resolved.map((e) => ({
                sessionKey,
                driverNumber: e.driver_number,
                driverId: e.driver_id,
                teamId: e.team_id,
              })),
            );
          }
          if (unresolved.length > 0) {
            await tx.insert(unresolvedEntries).values(
              unresolved.map((u) => ({
                sessionKey,
                driverNumber: u.driver_number,
                raw: u.raw,
                reason: u.reason,
              })),
            );
          }
        }

        const replace = async <T extends object>(
          table: { sessionKey: AnyPgColumn },
          rows: T[],
          fetched: number,
          insert: (rows: T[]) => PromiseLike<unknown>,
        ) => {
          if (fetched === 0) return;
          await tx.delete(table as unknown as PgTable).where(eq(table.sessionKey, sessionKey));
          await insertChunks(insert, rows);
        };
        await replace(laps, lapsOut.rows, lapRows.length, (r) =>
          tx.insert(laps).values(r).onConflictDoNothing(),
        );
        await replace(stints, stintsOut.rows, stintRows.length, (r) =>
          tx.insert(stints).values(r).onConflictDoNothing(),
        );
        await replace(pitStops, pitsOut.rows, pitRows.length, (r) =>
          tx.insert(pitStops).values(r).onConflictDoNothing(),
        );
        await replace(timingSamples, samplesOut.rows, intervalRows.length, (r) =>
          tx.insert(timingSamples).values(r),
        );
        await replace(raceControl, rcOut, rcRows.length, (r) => tx.insert(raceControl).values(r));
        await replace(weather, weatherOut, weatherRows.length, (r) => tx.insert(weather).values(r));
        await replace(results, resultRows, resultRows.length, (r) =>
          tx.insert(results).values(r).onConflictDoNothing(),
        );
      });

      const counts: SessionLightCounts = {
        laps: lapsOut.rows.length,
        stints: stintsOut.rows.length,
        pits: pitsOut.rows.length,
        samples: samplesOut.rows.length,
        raceControl: rcOut.length,
        weather: weatherOut.length,
        results: resultRows.length,
        unresolved: unresolved.length,
      };
      ctx.addRows(
        counts.laps +
          counts.stints +
          counts.pits +
          counts.samples +
          counts.raceControl +
          counts.weather +
          counts.results,
      );
      return counts;
    },
    { sessionKey },
    log,
  );
}
