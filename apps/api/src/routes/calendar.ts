import { asc, eq } from "drizzle-orm";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { schema } from "@slipstream/db";
import { CalendarDto } from "@slipstream/shared";
import { SeasonParams, badRequest, cacheFor, type RouteDeps } from "../http.js";
import { toCircuit, toForecastHour, toMeetingSummary, toSessionSummary } from "../refs.js";

const { circuits, meetings, sessions, weatherForecasts } = schema;

export const calendarRoutes: FastifyPluginCallbackZod<RouteDeps> = (app, { db, now }, done) => {
  app.get(
    "/calendar/:season",
    {
      schema: {
        tags: ["calendar"],
        summary: "Meetings of a season with circuits, sessions and forecasts",
        params: SeasonParams,
        response: { 200: CalendarDto, ...badRequest },
      },
    },
    async (req, reply) => {
      const { season } = req.params;
      const [meetingRows, sessionRows, forecastRows] = await Promise.all([
        db
          .select({ meeting: meetings, circuit: circuits })
          .from(meetings)
          .leftJoin(circuits, eq(circuits.id, meetings.circuitId))
          .where(eq(meetings.season, season))
          .orderBy(asc(meetings.dateStart)),
        db
          .select({ session: sessions })
          .from(sessions)
          .innerJoin(meetings, eq(meetings.meetingKey, sessions.meetingKey))
          .where(eq(meetings.season, season))
          .orderBy(asc(sessions.startsAt)),
        db
          .select({ forecast: weatherForecasts })
          .from(weatherForecasts)
          .innerJoin(meetings, eq(meetings.meetingKey, weatherForecasts.meetingKey))
          .where(eq(meetings.season, season))
          .orderBy(asc(weatherForecasts.at)),
      ]);
      const sessionsOf = Map.groupBy(sessionRows, (r) => r.session.meetingKey);
      const forecastOf = Map.groupBy(forecastRows, (r) => r.forecast.meetingKey);

      cacheFor(reply, season < now().getUTCFullYear() && meetingRows.length > 0);
      return {
        season,
        meetings: meetingRows.map(({ meeting, circuit }) => ({
          ...toMeetingSummary(meeting),
          dateStart: meeting.dateStart.toISOString(),
          circuit: toCircuit(circuit),
          sessions: (sessionsOf.get(meeting.meetingKey) ?? []).map((r) =>
            toSessionSummary(r.session),
          ),
          forecast: (forecastOf.get(meeting.meetingKey) ?? []).map((r) =>
            toForecastHour(r.forecast),
          ),
        })),
      };
    },
  );
  done();
};
