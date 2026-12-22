import { createRequire } from "node:module";
import { constants } from "node:zlib";
import compress from "@fastify/compress";
import cors from "@fastify/cors";
import etag from "@fastify/etag";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { Db } from "@slipstream/db";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { createVerifier } from "./auth.js";
import type { ApiEnv } from "./env.js";
import type { RouteDeps } from "./http.js";
import type { LiveHub } from "./liveHub.js";
import { calendarRoutes } from "./routes/calendar.js";
import { driverRoutes } from "./routes/drivers.js";
import { homeRoutes } from "./routes/home.js";
import { liveRoutes } from "./routes/live.js";
import { meRoutes } from "./routes/me.js";
import { sessionRoutes } from "./routes/sessions.js";
import { standingsRoutes } from "./routes/standings.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

export interface AppDeps {
  env: ApiEnv;
  db: Db;
  live: LiveHub;
  now?: () => Date;
}

export function buildApp({ env, db, live, now = () => new Date() }: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: env.LOG_LEVEL === "silent" ? false : { level: env.LOG_LEVEL },
    trustProxy: (_address: string, hop: number) => hop < env.TRUST_PROXY_HOPS,
    genReqId: () => crypto.randomUUID(),
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook("onRequest", (req, reply, done) => {
    void reply.header("x-request-id", req.id);
    done();
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const statusCode = err.statusCode ?? 500;
    if (statusCode >= 500) {
      req.log.error({ err }, "request failed");
      return reply
        .code(500)
        .send({ statusCode: 500, error: "Internal Server Error", message: "Something went wrong" });
    }
    const error = { 400: "Bad Request", 404: "Not Found", 429: "Too Many Requests" }[statusCode];
    return reply
      .code(statusCode)
      .send({ statusCode, error: error ?? "Error", message: err.message });
  });

  void app.register(cors, { origin: [env.WEB_ORIGIN], methods: ["GET", "HEAD", "PUT"] });

  // Registered before the rate limiter, so health checks are never throttled.
  app.withTypeProvider<ZodTypeProvider>().get(
    "/healthz",
    {
      schema: {
        response: { 200: z.object({ status: z.literal("ok"), version: z.string() }) },
      },
    },
    () => ({ status: "ok" as const, version }),
  );

  void app.register(rateLimit, { max: env.RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" });
  // Telemetry is mostly small integers, which compress about four to one. Brotli's default level
  // is meant for files compressed once, not for every response. The live stream is not touched.
  void app.register(compress, {
    brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } },
  });
  // Weak, because the same answer goes out in several encodings.
  void app.register(etag, { weak: true });
  void app.register(swagger, {
    openapi: {
      info: {
        title: "Slipstream API",
        description: "F1 sessions, timing, results and standings since 2023. Unofficial.",
        version,
      },
      components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    },
    transform: jsonSchemaTransform,
  });
  void app.register(swaggerUi, { routePrefix: "/docs" });

  const deps: RouteDeps & { prefix: string } = { db, now, prefix: "/api" };
  void app.register(calendarRoutes, deps);
  void app.register(sessionRoutes, deps);
  void app.register(standingsRoutes, deps);
  void app.register(driverRoutes, deps);
  void app.register(homeRoutes, deps);
  void app.register(liveRoutes, { live, prefix: "/api" });
  void app.register(meRoutes, { db, verifyUser: createVerifier(env), prefix: "/api" });

  return app;
}
