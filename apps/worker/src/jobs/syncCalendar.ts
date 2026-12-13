import { sql } from "drizzle-orm";
import { loadCircuitLine, schema, type Db } from "@slipstream/db";
import {
  JolpicaSchedule,
  OpenF1Meeting,
  OpenF1Session,
  liveWindowEnd,
  mapSessionKind,
  projectOutline,
} from "@slipstream/shared";
import type { UpstreamClient } from "../upstream/client.js";
import { getOpenF1List } from "../upstream/openf1.js";
import { consoleLogger, runJob, type Logger } from "./runJob.js";

const { circuits, meetings, sessions } = schema;

export interface SyncCalendarDeps {
  db: Db;
  openf1: UpstreamClient;
  jolpica: UpstreamClient;
  now?: () => Date;
  log?: Logger;
}

export type SyncCalendarResult = { meetings: number; sessions: number } | { deferredUntil: Date };

const DAY_MS = 86_400_000;
const MATCH_DAYS = 3;

/** Whole UTC calendar days since the epoch for an ISO date or datetime. */
function utcDay(iso: string): number {
  const t = new Date(iso);
  return Math.floor(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) / DAY_MS);
}

export async function syncCalendar(
  deps: SyncCalendarDeps,
  season: number,
): Promise<SyncCalendarResult> {
  const { db, openf1, jolpica, now = () => new Date(), log = consoleLogger } = deps;

  return runJob(
    db,
    "sync:calendar",
    async (ctx) => {
      const known = await db
        .select({ starts_at: sessions.startsAt, ends_at: sessions.endsAt })
        .from(sessions);
      const deferredUntil = liveWindowEnd(now(), known);
      if (deferredUntil) {
        ctx.log.info("sync:calendar deferred: live window", { deferredUntil });
        return { deferredUntil };
      }

      const query = { year: season };
      const meetingRows = await getOpenF1List(openf1, "/meetings", query, OpenF1Meeting);
      const sessionRows = await getOpenF1List(openf1, "/sessions", query, OpenF1Session);
      const races = await jolpica.get(`/${season}.json`, { limit: 100 }, JolpicaSchedule);

      const raceDays = races.map((race) => ({ race, day: utcDay(race.date) }));
      const matched = new Map<number, (typeof races)[number]>();
      for (const m of meetingRows) {
        const d = utcDay(m.date_start);
        let best: { race: (typeof races)[number]; dist: number } | undefined;
        for (const { race, day } of raceDays) {
          const dist = Math.abs(day - d);
          if (dist <= MATCH_DAYS && (!best || dist < best.dist)) best = { race, dist };
        }
        if (best) matched.set(m.meeting_key, best.race);
      }

      const circuitRows = new Map<string, typeof circuits.$inferInsert>();
      for (const race of matched.values()) {
        const c = race.Circuit;
        if (circuitRows.has(c.circuitId)) continue;
        const line = loadCircuitLine(c.circuitId);
        if (!line) ctx.log.warn(`no vendored outline for circuit ${c.circuitId}`);
        const projected = line ? projectOutline(line) : null;
        circuitRows.set(c.circuitId, {
          id: c.circuitId,
          name: c.circuitName,
          locality: c.Location.locality,
          country: c.Location.country,
          lat: Number(c.Location.lat),
          lng: Number(c.Location.long),
          outline: projected ? projected.points : null,
          outlineLength: projected ? projected.length : null,
        });
      }

      const meetingValues = meetingRows.map((m) => {
        const race = matched.get(m.meeting_key);
        return {
          meetingKey: m.meeting_key,
          season,
          round: race ? Number(race.round) : null,
          name: m.meeting_name,
          circuitId: race ? race.Circuit.circuitId : null,
          dateStart: new Date(m.date_start),
        };
      });
      const sessionValues: Array<typeof sessions.$inferInsert> = [];
      for (const s of sessionRows) {
        let kind: ReturnType<typeof mapSessionKind>;
        try {
          kind = mapSessionKind(s.session_name, s.session_type);
        } catch {
          ctx.log.warn(`skipping session ${s.session_key}: unknown name "${s.session_name}"`);
          continue;
        }
        sessionValues.push({
          sessionKey: s.session_key,
          meetingKey: s.meeting_key,
          kind,
          name: s.session_name,
          startsAt: new Date(s.date_start),
          endsAt: new Date(s.date_end),
        });
      }

      await db.transaction(async (tx) => {
        const cs = [...circuitRows.values()];
        if (cs.length > 0) {
          await tx
            .insert(circuits)
            .values(cs)
            .onConflictDoUpdate({
              target: circuits.id,
              set: {
                name: sql`excluded.name`,
                locality: sql`excluded.locality`,
                country: sql`excluded.country`,
                lat: sql`excluded.lat`,
                lng: sql`excluded.lng`,
                outline: sql`coalesce(excluded.outline, ${circuits.outline})`,
                outlineLength: sql`coalesce(excluded.outline_length, ${circuits.outlineLength})`,
              },
            });
        }
        if (meetingValues.length > 0) {
          await tx
            .insert(meetings)
            .values(meetingValues)
            .onConflictDoUpdate({
              target: meetings.meetingKey,
              set: {
                season: sql`excluded.season`,
                round: sql`excluded.round`,
                name: sql`excluded.name`,
                circuitId: sql`excluded.circuit_id`,
                dateStart: sql`excluded.date_start`,
              },
            });
        }
        if (sessionValues.length > 0) {
          await tx
            .insert(sessions)
            .values(sessionValues)
            .onConflictDoUpdate({
              target: sessions.sessionKey,
              set: {
                meetingKey: sql`excluded.meeting_key`,
                kind: sql`excluded.kind`,
                name: sql`excluded.name`,
                startsAt: sql`excluded.starts_at`,
                endsAt: sql`excluded.ends_at`,
              },
            });
        }
      });

      ctx.addRows(circuitRows.size + meetingValues.length + sessionValues.length);
      return { meetings: meetingValues.length, sessions: sessionValues.length };
    },
    { season },
    log,
  );
}
