import { eq } from "drizzle-orm";
import { schema, type Db } from "@slipstream/db";
import { OpenMeteoHourly } from "@slipstream/shared";
import type { UpstreamClient } from "../upstream/client.js";
import { consoleLogger, runJob, type Logger } from "./runJob.js";

const { meetings, circuits, sessions, weatherForecasts } = schema;

export interface SyncForecastsDeps {
  db: Db;
  openmeteo: UpstreamClient;
  now?: () => Date;
  log?: Logger;
}

const DAY_MS = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export async function syncForecasts(
  deps: SyncForecastsDeps,
  meetingKey: number,
): Promise<{ hours: number }> {
  const { db, openmeteo, now = () => new Date(), log = consoleLogger } = deps;

  return runJob(
    db,
    "sync:forecasts",
    async (ctx) => {
      const [meeting] = await db
        .select({
          name: meetings.name,
          dateStart: meetings.dateStart,
          lat: circuits.lat,
          lng: circuits.lng,
        })
        .from(meetings)
        .leftJoin(circuits, eq(circuits.id, meetings.circuitId))
        .where(eq(meetings.meetingKey, meetingKey));
      if (!meeting) throw new Error(`unknown meeting ${meetingKey}`);
      if (meeting.lat === null || meeting.lng === null) {
        throw new Error(`meeting ${meetingKey} (${meeting.name}) has no circuit coordinates`);
      }

      const rows = await db
        .select({ kind: sessions.kind, startsAt: sessions.startsAt })
        .from(sessions)
        .where(eq(sessions.meetingKey, meetingKey));
      const race = rows.find((r) => r.kind === "race");
      const last = rows.reduce<Date | null>(
        (acc, r) => (acc === null || r.startsAt > acc ? r.startsAt : acc),
        null,
      );
      // Window: two days before race day through race day, in UTC.
      const raceDay = race?.startsAt ?? last ?? meeting.dateStart;
      const startDate = ymd(new Date(raceDay.getTime() - 2 * DAY_MS));
      const endDate = ymd(raceDay);

      const body = await openmeteo.get(
        "/v1/forecast",
        {
          latitude: meeting.lat,
          longitude: meeting.lng,
          start_date: startDate,
          end_date: endDate,
          hourly: "temperature_2m,precipitation_probability,wind_speed_10m",
          timezone: "UTC",
        },
        OpenMeteoHourly,
      );
      const h = body.hourly;
      const fetchedAt = now();
      const out = h.time.map((t, i) => ({
        meetingKey,
        at: new Date(`${t}:00Z`),
        tempC: h.temperature_2m[i] ?? null,
        rainProb: h.precipitation_probability[i] ?? null,
        windKmh: h.wind_speed_10m[i] ?? null,
        fetchedAt,
      }));

      if (out.length > 0) {
        await db.transaction(async (tx) => {
          await tx.delete(weatherForecasts).where(eq(weatherForecasts.meetingKey, meetingKey));
          await tx.insert(weatherForecasts).values(out);
        });
      }

      ctx.addRows(out.length);
      return { hours: out.length };
    },
    { meetingKey },
    log,
  );
}
