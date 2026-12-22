import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { ConstructorStandingsDto, DriverStandingsDto } from "@slipstream/shared";
import { SeasonParams, badRequest, cacheFor, type RouteDeps } from "../http.js";
import { loadConstructorStandings, loadDriverStandings } from "../standings.js";

export const standingsRoutes: FastifyPluginCallbackZod<RouteDeps> = (app, { db, now }, done) => {
  const settled = (body: { season: number; round: number | null }) =>
    body.season < now().getUTCFullYear() && body.round !== null;

  app.get(
    "/standings/:season/drivers",
    {
      schema: {
        tags: ["standings"],
        summary: "Drivers' championship with per-round history",
        params: SeasonParams,
        response: { 200: DriverStandingsDto, ...badRequest },
      },
    },
    async (req, reply) => {
      const body = await loadDriverStandings(db, req.params.season);
      cacheFor(reply, settled(body));
      return body;
    },
  );

  app.get(
    "/standings/:season/constructors",
    {
      schema: {
        tags: ["standings"],
        summary: "Constructors' championship with per-round history",
        params: SeasonParams,
        response: { 200: ConstructorStandingsDto, ...badRequest },
      },
    },
    async (req, reply) => {
      const body = await loadConstructorStandings(db, req.params.season);
      cacheFor(reply, settled(body));
      return body;
    },
  );
  done();
};
