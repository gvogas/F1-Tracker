import { createRequire } from "node:module";
import cors from "@fastify/cors";
import type { Db } from "@slipstream/db";
import Fastify, { type FastifyInstance } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import type { ApiEnv } from "./env.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

export interface AppDeps {
  env: ApiEnv;
  db?: Db;
}

export function buildApp({ env }: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: env.LOG_LEVEL === "silent" ? false : { level: env.LOG_LEVEL },
    genReqId: () => crypto.randomUUID(),
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  void app.register(cors, { origin: [env.WEB_ORIGIN] });

  app.withTypeProvider<ZodTypeProvider>().get(
    "/healthz",
    {
      schema: {
        response: { 200: z.object({ status: z.literal("ok"), version: z.string() }) },
      },
    },
    () => ({ status: "ok" as const, version }),
  );

  return app;
}
