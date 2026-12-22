import type { ServerResponse } from "node:http";
import type { FastifyPluginCallbackZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { ApiErrorDto, LiveSnapshotDto, type LiveBatch } from "@slipstream/shared";
import type { LiveHub } from "../liveHub.js";

const HEARTBEAT_MS = 15_000;
const MAX_CLIENTS = 1_000;
/** Enough for a household or an office, too few to take every place. */
const MAX_PER_ADDRESS = 20;
/** A client this far behind is dropped; it reconnects and resumes or gets a snapshot. */
const MAX_BUFFERED_BYTES = 1_000_000;

export interface LiveRouteDeps {
  live: LiveHub;
  heartbeatMs?: number;
}

const message = (event: string, id: number, data: unknown): string =>
  `event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`;
const delta = ({ seq, at, events }: LiveBatch) => message("delta", seq, { at, events });

export const liveRoutes: FastifyPluginCallbackZod<LiveRouteDeps> = (
  app,
  { live, heartbeatMs = HEARTBEAT_MS },
  done,
) => {
  /** Each open stream and the address it came from. */
  const clients = new Map<ServerResponse, string>();

  // One string per batch, however many clients there are.
  const unsubscribe = live.subscribe((batch) => {
    const text = delta(batch);
    for (const client of clients.keys()) write(client, text);
  });
  const heartbeat = setInterval(() => {
    for (const client of clients.keys()) write(client, ": ping\n\n");
  }, heartbeatMs);

  function write(client: ServerResponse, text: string): void {
    client.write(text);
    if (client.writableLength > MAX_BUFFERED_BYTES) client.destroy();
  }

  // Open streams would otherwise keep the server from closing.
  app.addHook("preClose", (next) => {
    clearInterval(heartbeat);
    unsubscribe();
    for (const client of clients.keys()) client.end();
    next();
  });

  app.get(
    "/live/snapshot",
    {
      schema: {
        tags: ["live"],
        summary: "What is on air now; `state` is null when nothing is",
        response: { 200: LiveSnapshotDto },
      },
    },
    (_req, reply) => {
      void reply.header("cache-control", "no-store");
      return live.snapshot();
    },
  );

  app.get(
    "/live/stream",
    {
      exposeHeadRoute: false,
      schema: {
        tags: ["live"],
        summary: "Server-sent events: a `snapshot`, then a `delta` for every change",
        description:
          "Event ids increase. Reconnecting with `Last-Event-ID` resumes with what was missed, or with a new `snapshot` after a longer break.",
        headers: z.object({ "last-event-id": z.string().optional() }),
        response: { 200: z.string(), 503: ApiErrorDto },
      },
    },
    (req, reply) => {
      const mine = [...clients.values()].filter((ip) => ip === req.ip).length;
      if (clients.size >= MAX_CLIENTS || mine >= MAX_PER_ADDRESS) {
        void reply.code(503).send({
          statusCode: 503,
          error: "Service Unavailable",
          message: "Too many live viewers, try again shortly",
        });
        return;
      }
      const last = Number(req.headers["last-event-id"]);
      const missed = Number.isInteger(last) && last > 0 ? live.since(last) : null;

      reply.hijack();
      const client = reply.raw;
      // Hijacking skips Fastify's own headers, so pass on the ones hooks have set (CORS etc.).
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) client.setHeader(name, value);
      }
      client.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        // Tells nginx-style proxies not to buffer the stream.
        "x-accel-buffering": "no",
      });
      const forget = () => clients.delete(client);
      client.on("close", forget);
      client.on("error", forget);
      if (missed) client.write(missed.map(delta).join("") || ": resumed\n\n");
      else {
        const { seq, state } = live.snapshot();
        client.write(message("snapshot", seq, { state }));
      }
      clients.set(client, req.ip);
    },
  );
  done();
};
