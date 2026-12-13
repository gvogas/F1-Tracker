import { and, eq } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import { JolpicaConstructorStandings, JolpicaDriverStandings } from "@slipstream/shared";
import type { UpstreamClient } from "../upstream/client.js";
import { consoleLogger, runJob, type Logger } from "./runJob.js";
import { upsertDrivers, upsertTeams } from "./upsertReference.js";

const { driverStandings, constructorStandings } = schema;

export interface SyncStandingsDeps {
  db: Db;
  jolpica: UpstreamClient;
  log?: Logger;
}

export async function syncStandings(
  deps: SyncStandingsDeps,
  season: number,
  round: number,
): Promise<{ drivers: number; constructors: number }> {
  const { db, jolpica, log = consoleLogger } = deps;

  return runJob(
    db,
    "sync:standings",
    async (ctx) => {
      // ---- Fetch everything before opening the transaction.
      const q = { limit: 100 };
      const driverLists = await jolpica.get(
        `/${season}/${round}/driverStandings.json`,
        q,
        JolpicaDriverStandings,
      );
      const constructorLists = await jolpica.get(
        `/${season}/${round}/constructorStandings.json`,
        q,
        JolpicaConstructorStandings,
      );
      const driverEntries = driverLists.flatMap((l) => l.DriverStandings);
      const constructorEntries = constructorLists.flatMap((l) => l.ConstructorStandings);

      const driverRows = driverEntries.map((s, i) => ({
        driverId: s.Driver.driverId,
        position: Number(s.position ?? s.positionText) || i + 1,
        points: Number(s.points),
        wins: Number(s.wins),
      }));
      const constructorRows = constructorEntries.map((s, i) => ({
        teamId: s.Constructor.constructorId,
        position: Number(s.position ?? s.positionText) || i + 1,
        points: Number(s.points),
        wins: Number(s.wins),
      }));

      await db.transaction(async (tx) => {
        if (driverRows.length > 0) {
          await upsertDrivers(
            tx,
            driverEntries.map((s) => ({
              id: s.Driver.driverId,
              code: s.Driver.code ?? null,
              firstName: s.Driver.givenName,
              lastName: s.Driver.familyName,
              nationality: s.Driver.nationality ?? null,
            })),
          );
          await tx
            .delete(driverStandings)
            .where(and(eq(driverStandings.season, season), eq(driverStandings.round, round)));
          await tx.insert(driverStandings).values(driverRows.map((r) => ({ season, round, ...r })));
        }
        if (constructorRows.length > 0) {
          await upsertTeams(
            tx,
            constructorEntries.map((s) => ({
              id: s.Constructor.constructorId,
              name: s.Constructor.name,
              colour: null,
            })),
          );
          await tx
            .delete(constructorStandings)
            .where(
              and(eq(constructorStandings.season, season), eq(constructorStandings.round, round)),
            );
          await tx
            .insert(constructorStandings)
            .values(constructorRows.map((r) => ({ season, round, ...r })));
        }
      });

      ctx.addRows(driverRows.length + constructorRows.length);
      return { drivers: driverRows.length, constructors: constructorRows.length };
    },
    { season, round },
    log,
  );
}
