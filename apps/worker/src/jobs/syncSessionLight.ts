import { and, eq, isNotNull, max, or } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { schema, type Db } from "@slipstream/db";
import {
  JolpicaConstructors,
  JolpicaDrivers,
  JolpicaQualifying,
  JolpicaResults,
  JolpicaSprintResults,
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Pit,
  OpenF1Position,
  OpenF1RaceControl,
  OpenF1Stint,
  OpenF1Weather,
  liveWindowEnd,
  resolveEntries,
} from "@slipstream/shared";
import type { UpstreamClient } from "../upstream/client.js";
import { getOpenF1List } from "../upstream/openf1.js";
import { consoleLogger, runJob, type Logger } from "./runJob.js";
import { upsertDrivers, upsertTeams } from "./upsertReference.js";
import {
  headshots,
  mapLaps,
  mapPits,
  mapQualifying,
  mapRaceControl,
  mapResults,
  mapSamples,
  mapStints,
  mapWeather,
  teamColours,
} from "./sessionLight/mappers.js";

const {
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

export type SyncSessionLightResult =
  | (SessionLightCounts & {
      /** Set when something is not published yet, so the session must be synced again. */
      incomplete?: string;
    })
  | { deferredUntil: Date };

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
      const of1Drivers = await getOpenF1List(openf1, "/drivers", q, OpenF1Driver);
      const lapRows = await getOpenF1List(openf1, "/laps", q, OpenF1Lap);
      const stintRows = await getOpenF1List(openf1, "/stints", q, OpenF1Stint);
      const pitRows = await getOpenF1List(openf1, "/pit", q, OpenF1Pit);
      const intervalRows = await getOpenF1List(openf1, "/intervals", q, OpenF1Interval);
      const positionRows = await getOpenF1List(openf1, "/position", q, OpenF1Position);
      const rcRows = await getOpenF1List(openf1, "/race_control", q, OpenF1RaceControl);
      const weatherRows = await getOpenF1List(openf1, "/weather", q, OpenF1Weather);

      const seasonQ = { limit: 100 };
      const jolDrivers = await jolpica.get(`/${season}/drivers.json`, seasonQ, JolpicaDrivers);
      const jolTeams = await jolpica.get(
        `/${season}/constructors.json`,
        seasonQ,
        JolpicaConstructors,
      );

      const fetchRaceResults = (r: number, s = season) =>
        jolpica.get(`/${s}/${r}/results.json`, seasonQ, JolpicaResults);
      // Resolver input: this round's results, else walk back to the latest non-empty round.
      let thisRound: ReturnType<typeof mapResults> | null = null;
      let resolverRaces: Awaited<ReturnType<typeof fetchRaceResults>> = [];
      for (let r = round; r >= 1 && resolverRaces.length === 0; r--) {
        resolverRaces = await fetchRaceResults(r);
        if (r === round) thisRound = mapResults(resolverRaces, sessionKey);
      }
      // Before the first race of a season, last season's field is the best there is.
      const fromLastSeason = resolverRaces.length === 0;
      if (fromLastSeason) {
        const [last] = await db
          .select({ round: max(meetings.round) })
          .from(meetings)
          .where(eq(meetings.season, season - 1));
        for (let r = last?.round ?? 0; r >= 1 && resolverRaces.length === 0; r--) {
          resolverRaces = await fetchRaceResults(r, season - 1);
        }
      }

      let resultRows: Array<typeof results.$inferInsert> = [];
      if (kind === "race") resultRows = thisRound ?? [];
      else if (kind === "sprint") {
        const sprint = await jolpica.get(
          `/${season}/${round}/sprint.json`,
          seasonQ,
          JolpicaSprintResults,
        );
        resultRows = mapResults(sprint, sessionKey);
      } else if (kind === "qualifying") {
        const qualifying = await jolpica.get(
          `/${season}/${round}/qualifying.json`,
          seasonQ,
          JolpicaQualifying,
        );
        resultRows = mapQualifying(qualifying, sessionKey);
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
        seasonDrivers: jolDrivers.map((d) => ({
          driverId: d.driverId,
          familyName: d.familyName,
          permanentNumber: d.permanentNumber,
        })),
        ...(fromLastSeason
          ? { teams: jolTeams.map((t) => ({ id: t.constructorId, name: t.name })) }
          : {}),
      });
      const byNumber = new Map(resolved.map((e) => [e.driver_number, e]));
      const driverIdOf = (n: number) => byNumber.get(n)?.driver_id;
      // With last season's field, a driver may still be under their old team: no colours from that.
      const colours = fromLastSeason
        ? new Map<string, string>()
        : teamColours(of1Drivers, (n) => byNumber.get(n)?.team_id);

      const lapsOut = mapLaps(lapRows, driverIdOf, sessionKey);
      const stintsOut = mapStints(stintRows, driverIdOf, sessionKey);
      const pitsOut = mapPits(pitRows, driverIdOf, sessionKey);
      const samplesOut = mapSamples(intervalRows, positionRows, driverIdOf, sessionKey);
      const rcOut = mapRaceControl(rcRows, sessionKey);
      const weatherOut = mapWeather(weatherRows, sessionKey);

      const headshotOf = headshots(of1Drivers, driverIdOf);
      // Entries refer to these, and Jolpica may not list them for the new season yet.
      const old = fromLastSeason ? resolverRaces.flatMap((race) => race.Results) : [];
      const driverInfo = new Map(
        [...old.map((r) => r.Driver), ...jolDrivers].map((d) => [d.driverId, d]),
      );
      const teamInfo = new Map(
        [...old.map((r) => r.Constructor), ...jolTeams].map((t) => [t.constructorId, t]),
      );
      const driverValues = [...driverInfo.values()].map((d) => ({
        id: d.driverId,
        code: d.code ?? null,
        firstName: d.givenName,
        lastName: d.familyName,
        nationality: d.nationality ?? null,
        headshotUrl: headshotOf.get(d.driverId) ?? null,
      }));
      const teamValues = [...teamInfo.values()].map((t) => ({
        id: t.constructorId,
        name: t.name,
        colour: colours.get(t.constructorId) ?? null,
      }));

      let samplesWritten = samplesOut.rows.length;
      await db.transaction(async (tx) => {
        const insertChunks = async <T extends object>(
          insert: (rows: T[]) => PromiseLike<unknown>,
          rows: T[],
        ) => {
          for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
        };
        await upsertDrivers(tx, driverValues);
        await upsertTeams(tx, teamValues);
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
        // Samples merge two endpoints. If one came back empty, replacing would erase what it
        // supplied last time, so keep the stored rows in that case.
        const lost = [
          ...(positionRows.length === 0 ? [isNotNull(timingSamples.position)] : []),
          ...(intervalRows.length === 0
            ? [isNotNull(timingSamples.gapToLeaderMs), isNotNull(timingSamples.gapToLeaderLaps)]
            : []),
        ];
        const [wouldLose] =
          lost.length === 0
            ? []
            : await tx
                .select({ id: timingSamples.id })
                .from(timingSamples)
                .where(and(eq(timingSamples.sessionKey, sessionKey), or(...lost)))
                .limit(1);
        if (wouldLose) {
          ctx.log.warn("sync:session-light kept stored samples: positions or intervals are empty", {
            sessionKey,
          });
          samplesWritten = 0;
        } else {
          await replace(timingSamples, samplesOut.rows, samplesOut.rows.length, (r) =>
            tx.insert(timingSamples).values(r),
          );
        }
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
        samples: samplesWritten,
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
      const missing = [
        ...(of1Drivers.length === 0 ? ["drivers"] : []),
        ...(lapRows.length === 0 ? ["laps"] : []),
      ];
      const hasResults = kind === "race" || kind === "sprint" || kind === "qualifying";
      const waiting = [
        ...(missing.length > 0 ? [`OpenF1 has no ${missing.join(" or ")}`] : []),
        ...(hasResults && resultRows.length === 0 ? ["Jolpica has no results"] : []),
      ];
      if (waiting.length > 0) {
        const incomplete = `${waiting.join(" and ")} for session ${sessionKey} yet`;
        ctx.log.warn(`sync:session-light incomplete: ${incomplete}`);
        return { ...counts, incomplete };
      }
      return counts;
    },
    { sessionKey },
    log,
  );
}
