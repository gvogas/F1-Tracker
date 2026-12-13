import type { z } from "zod";
import { UpstreamHttpError, type UpstreamClient } from "./client.js";

/** OpenF1 answers HTTP 404 ("No results found.") for a query with no rows; treat that as []. */
export async function getOpenF1List<T>(
  client: UpstreamClient,
  path: string,
  query: Record<string, string | number | undefined>,
  schema: z.ZodType<T[]>,
): Promise<T[]> {
  try {
    return await client.get(path, query, schema);
  } catch (err) {
    if (err instanceof UpstreamHttpError && err.status === 404) return [];
    throw err;
  }
}
