import type { z } from "zod";
import { createRateLimiter, type RateLimits } from "./rateLimiter.js";

export type UpstreamName = "openf1" | "jolpica" | "openmeteo";

export class UpstreamHttpError extends Error {
  constructor(
    readonly source: UpstreamName,
    readonly path: string,
    readonly status: number,
  ) {
    super(`${source} ${path} responded with HTTP ${status}`);
    this.name = "UpstreamHttpError";
  }
}

export class UpstreamSchemaError extends Error {
  constructor(
    readonly source: UpstreamName,
    readonly path: string,
    readonly issues: z.core.$ZodIssue[],
  ) {
    super(
      `${source} ${path} returned an invalid payload: ${issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`,
    );
    this.name = "UpstreamSchemaError";
  }
}

export interface UpstreamClientOptions {
  name: UpstreamName;
  baseUrl: string;
  limits: RateLimits;
  maxRetries?: number;
  fetch?: typeof fetch;
  random?: () => number;
}

export interface UpstreamClient {
  get<T>(
    path: string,
    query: Record<string, string | number | undefined>,
    schema: z.ZodType<T>,
  ): Promise<T>;
}

const MAX_WAIT_MS = 60_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed) * 1_000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

export function createUpstreamClient(opts: UpstreamClientOptions): UpstreamClient {
  const { name, baseUrl, limits, maxRetries = 4 } = opts;
  // Late-bound so test interceptors (msw) that patch globalThis.fetch after creation still apply.
  const doFetch: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const random = opts.random ?? Math.random;
  const limiter = createRateLimiter(limits);

  const buildUrl = (path: string, query: Record<string, string | number | undefined>) => {
    const qs = Object.entries(query)
      .filter((e): e is [string, string | number] => e[1] !== undefined)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join("&");
    return `${baseUrl.replace(/\/+$/, "")}${path}${qs ? `?${qs}` : ""}`;
  };

  return {
    async get<T>(
      path: string,
      query: Record<string, string | number | undefined>,
      schema: z.ZodType<T>,
    ): Promise<T> {
      const url = buildUrl(path, query);
      for (let attempt = 0; ; attempt++) {
        await limiter.acquire();
        let retryAfter: number | undefined;
        let failure: unknown;
        try {
          const res = await doFetch(url, { headers: { "User-Agent": "slipstream-ingest" } });
          if (res.ok) {
            let body: unknown;
            try {
              body = await res.json();
            } catch {
              throw new UpstreamSchemaError(name, path, [
                { code: "custom", path: [], message: "response body is not valid JSON" },
              ]);
            }
            const parsed = schema.safeParse(body);
            if (!parsed.success) throw new UpstreamSchemaError(name, path, parsed.error.issues);
            return parsed.data;
          }
          // Fire-and-forget: a cancel rejection or hang must never mask the HTTP status.
          void res.body?.cancel().catch(() => {});
          if (res.status !== 429 && res.status < 500) {
            throw new UpstreamHttpError(name, path, res.status);
          }
          failure = new UpstreamHttpError(name, path, res.status);
          retryAfter = parseRetryAfter(res.headers.get("Retry-After"));
        } catch (err) {
          if (err instanceof UpstreamSchemaError) throw err;
          if (err instanceof UpstreamHttpError && !isRetryable(err)) throw err;
          failure = err;
        }
        if (attempt >= maxRetries) throw failure;
        const backoff = 500 * 2 ** attempt + random() * 250;
        await sleep(Math.min(retryAfter ?? backoff, MAX_WAIT_MS));
      }
    },
  };
}

function isRetryable(err: UpstreamHttpError): boolean {
  return err.status === 429 || err.status >= 500;
}
