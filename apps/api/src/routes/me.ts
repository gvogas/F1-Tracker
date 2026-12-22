import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { schema, type Db } from "@slipstream/db";
import { ApiErrorDto, FavouritesDto } from "@slipstream/shared";
import type { VerifyUser } from "../auth.js";

const { drivers, teams, userFavourites } = schema;

declare module "fastify" {
  interface FastifyRequest {
    /** Set by requireUser on every /me route. */
    userId: string;
  }
}

export interface MeRouteDeps {
  db: Db;
  verifyUser: VerifyUser | null;
}

const errorBodies = { 401: ApiErrorDto, 503: ApiErrorDto };
const security = [{ bearer: [] }];

export const meRoutes: FastifyPluginCallbackZod<MeRouteDeps> = (app, { db, verifyUser }, done) => {
  app.decorateRequest("userId", "");

  // Later than onRequest, where the rate limiter counts: failed sign-ins must count too.
  app.addHook(
    "preValidation",
    async function requireUser(req: FastifyRequest, reply: FastifyReply) {
      void reply.header("cache-control", "private, no-store");
      if (!verifyUser) {
        return reply.code(503).send({
          statusCode: 503,
          error: "Service Unavailable",
          message: "Accounts are not set up on this server",
        });
      }
      const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
      const userId = token === undefined ? null : await verifyUser(token);
      if (userId === null) {
        return reply.code(401).header("www-authenticate", "Bearer").send({
          statusCode: 401,
          error: "Unauthorized",
          message: "Sign in to continue",
        });
      }
      req.userId = userId;
    },
  );

  app.get(
    "/me/favourites",
    {
      schema: {
        tags: ["me"],
        summary: "The signed-in user's favourites; both are null until chosen",
        security,
        response: { 200: FavouritesDto, ...errorBodies },
      },
    },
    async (req) => {
      const [row] = await db
        .select({ driverId: userFavourites.driverId, teamId: userFavourites.teamId })
        .from(userFavourites)
        .where(eq(userFavourites.userId, req.userId));
      return row ?? { driverId: null, teamId: null };
    },
  );

  app.put(
    "/me/favourites",
    {
      schema: {
        tags: ["me"],
        summary: "Replaces the signed-in user's favourites",
        security,
        body: FavouritesDto,
        response: { 200: FavouritesDto, 400: ApiErrorDto, ...errorBodies },
      },
    },
    async (req, reply) => {
      const { driverId, teamId } = req.body;
      const [driver] =
        driverId === null
          ? [true]
          : await db.select({ id: drivers.id }).from(drivers).where(eq(drivers.id, driverId));
      const [team] =
        teamId === null
          ? [true]
          : await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId));
      if (!driver || !team) {
        return reply.code(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: `No such ${driver ? "team" : "driver"}`,
        });
      }
      await db
        .insert(userFavourites)
        .values({ userId: req.userId, driverId, teamId })
        .onConflictDoUpdate({ target: userFavourites.userId, set: { driverId, teamId } });
      return { driverId, teamId };
    },
  );
  done();
};
