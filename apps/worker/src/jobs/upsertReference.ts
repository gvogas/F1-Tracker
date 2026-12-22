import { sql } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";

const { drivers, teams } = schema;

/** Transaction handle (or the Db itself) accepted by the reference upserts. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type DriverRow = typeof drivers.$inferInsert;
export type TeamRow = typeof teams.$inferInsert;

/** A null or absent headshot never clobbers a stored one. */
export async function upsertDrivers(tx: Tx, rows: DriverRow[]): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insert(drivers)
    .values(rows)
    .onConflictDoUpdate({
      target: drivers.id,
      set: {
        code: sql`excluded.code`,
        firstName: sql`excluded.first_name`,
        lastName: sql`excluded.last_name`,
        nationality: sql`excluded.nationality`,
        headshotUrl: sql`coalesce(excluded.headshot_url, ${drivers.headshotUrl})`,
      },
    });
}

/** A null incoming colour never clobbers a stored one. */
export async function upsertTeams(tx: Tx, rows: TeamRow[]): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insert(teams)
    .values(rows)
    .onConflictDoUpdate({
      target: teams.id,
      set: {
        name: sql`excluded.name`,
        colour: sql`coalesce(excluded.colour, ${teams.colour})`,
      },
    });
}
