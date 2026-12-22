import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import type { LiveEvent, LiveState } from "@slipstream/shared";
import type { LiveEntry } from "./f1Adapter.js";

const { laps, raceControl, sessionEntries, stints, timingSamples, weather } = schema;

/**
 * Stores a live session as it happens, so its pages work before OpenF1 has published it.
 * sync:session-light replaces these rows afterwards.
 */
export async function createRecorder(db: Db, sessionKey: number, entries: LiveEntry[]) {
  const values = entries.flatMap(({ driverNumber, driver, team }) =>
    team ? [{ sessionKey, driverNumber, driverId: driver.id, teamId: team.id }] : [],
  );
  if (values.length > 0) await db.insert(sessionEntries).values(values).onConflictDoNothing();
  // The feed repeats every message on connecting; take up where the last connection stopped.
  const stored = await db
    .select({ at: raceControl.at, message: raceControl.message })
    .from(raceControl)
    .where(eq(raceControl.sessionKey, sessionKey));
  const keyOf = (at: number, message: string | null) => `${at} ${message}`;
  const known = new Set(stored.map((m) => keyOf(m.at.getTime(), m.message)));

  return async function record(events: LiveEvent[], state: LiveState): Promise<void> {
    const moved = new Set<string>();
    const lapped = new Set<string>();
    const refitted = new Set<string>();
    const messages: Array<typeof raceControl.$inferInsert> = [];
    const samples: Array<typeof weather.$inferInsert> = [];
    // A reset is followed by the whole feed state, which says nothing about when it happened.
    const initial = events.some((e) => e.type === "reset");
    for (const event of events) {
      if (event.type === "timing" && !initial) {
        if ("position" in event || "gapToLeaderMs" in event || "intervalMs" in event) {
          moved.add(event.driverId);
        }
      } else if (event.type === "lap" && !initial) lapped.add(event.driverId);
      else if (event.type === "stint") refitted.add(event.driverId);
      else if (event.type === "race-control") {
        const { at, message } = event.message;
        // Times are to the second, so two messages can share one.
        if (known.has(keyOf(at, message))) continue;
        messages.push({ ...event.message, sessionKey, at: new Date(at) });
      } else if (event.type === "weather" && !initial) {
        samples.push({ ...event.sample, sessionKey, at: new Date(event.sample.at) });
      }
    }
    const driversOf = (ids: Set<string>) =>
      [...ids].flatMap((id) => {
        const driver = state.drivers[id];
        return driver ? [{ id, driver }] : [];
      });

    const at = new Date(state.at);
    const timing = driversOf(moved).map(({ id, driver: d }) => ({
      sessionKey,
      at,
      driverId: id,
      position: d.position,
      gapToLeaderMs: d.gapToLeaderMs,
      gapToLeaderLaps: d.gapToLeaderLaps,
      intervalMs: d.intervalMs,
      intervalLaps: d.intervalLaps,
    }));
    const lapRows = driversOf(lapped).flatMap(({ id, driver: d }) => {
      if (d.lap === null || d.lastLapMs === null) return [];
      // The lap counter may arrive with the lap time or just after it. If it has, the driver
      // is only moments into the lap it names.
      const counted = d.lapStartedAt !== null && state.at - d.lapStartedAt < d.lastLapMs / 2;
      const lapNumber = counted ? d.lap - 1 : d.lap;
      if (lapNumber < 1) return [];
      return [
        {
          sessionKey,
          driverId: id,
          lapNumber,
          lapMs: d.lastLapMs,
          s1Ms: d.sectors[0]?.ms ?? null,
          s2Ms: d.sectors[1]?.ms ?? null,
          s3Ms: d.sectors[2]?.ms ?? null,
          startedAt: new Date(state.at - d.lastLapMs),
        },
      ];
    });
    const stintRows = driversOf(refitted).flatMap(({ id, driver: { stint } }) =>
      stint
        ? [
            {
              sessionKey,
              driverId: id,
              stintNumber: stint.number,
              compound: stint.compound,
              lapStart: stint.lapStart,
              tyreAgeAtStart: stint.ageAtStart,
            },
          ]
        : [],
    );

    if (timing.length > 0) await db.insert(timingSamples).values(timing);
    if (lapRows.length > 0) {
      await db
        .insert(laps)
        .values(lapRows)
        .onConflictDoUpdate({
          target: [laps.sessionKey, laps.driverId, laps.lapNumber],
          set: {
            lapMs: sql`excluded.lap_ms`,
            s1Ms: sql`excluded.s1_ms`,
            s2Ms: sql`excluded.s2_ms`,
            s3Ms: sql`excluded.s3_ms`,
            startedAt: sql`excluded.started_at`,
          },
        });
    }
    if (stintRows.length > 0) {
      await db
        .insert(stints)
        .values(stintRows)
        .onConflictDoUpdate({
          target: [stints.sessionKey, stints.driverId, stints.stintNumber],
          set: { compound: sql`excluded.compound` },
        });
    }
    if (samples.length > 0) await db.insert(weather).values(samples);
    if (messages.length > 0) {
      await db.insert(raceControl).values(messages);
      for (const m of messages) known.add(keyOf(m.at.getTime(), m.message ?? null));
    }
  };
}
