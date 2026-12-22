import { z } from "zod";

// Telemetry is stored and sent as columns: one chunk per driver per minute, with each
// sample's time as the delta from the one before. That is about a tenth of a row per sample.

const int = z.number().int();
const ints = z.array(int);

export const LocationChunkDto = z.object({
  driverId: z.string(),
  t0: z.iso.datetime(),
  dt: ints,
  xs: ints,
  ys: ints,
});

export const CarChunkDto = z.object({
  driverId: z.string(),
  t0: z.iso.datetime(),
  dt: ints,
  speed: ints,
  throttle: ints,
  brake: ints,
  gear: ints,
  rpm: ints,
  drs: ints,
});

export const TrackTransformDto = z.object({
  matrix: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]),
  startFraction: z.number(),
  reversed: z.boolean(),
  rms: z.number(),
});

export const TelemetryWindowDto = z.object({
  status: z.literal("ready"),
  /** From OpenF1 x/y to the circuit's outline plane; null when they could not be matched. */
  transform: TrackTransformDto.nullable(),
  location: z.array(LocationChunkDto),
  car: z.array(CarChunkDto),
});

/**
 * "queued" and "hydrating": ask again in a few seconds. "failed": upstream could not supply
 * it; asking again later retries. "unavailable": the session is not over or has no entries.
 */
export const TelemetryPendingDto = z.object({
  status: z.enum(["queued", "hydrating", "failed", "unavailable"]),
});

export type LocationChunk = z.infer<typeof LocationChunkDto>;
export type CarChunk = z.infer<typeof CarChunkDto>;
export type TelemetryWindow = z.infer<typeof TelemetryWindowDto>;
export type TelemetryPending = z.infer<typeof TelemetryPendingDto>;

export const CHUNK_MS = 60_000;
const INT2_MAX = 32_767;

const clampInt2 = (n: number): number => Math.max(-INT2_MAX, Math.min(INT2_MAX, Math.round(n)));

export interface Chunk<K extends string> {
  t0: number;
  n: number;
  dt: number[];
  columns: Record<K, number[]>;
}

/**
 * Packs samples into chunks aligned to whole minutes. Samples are sorted first, and one that
 * repeats a timestamp is dropped. A silence too long for a smallint starts a new chunk.
 */
export function packChunks<K extends string>(
  samples: Array<{ at: number } & Record<K, number>>,
  keys: readonly K[],
  wide: readonly K[] = [],
): Array<Chunk<K>> {
  const chunks: Array<Chunk<K>> = [];
  let chunk: Chunk<K> | null = null;
  let previous = -Infinity;
  for (const sample of samples.toSorted((a, b) => a.at - b.at)) {
    const { at } = sample;
    if (at === previous) continue;
    if (
      chunk === null ||
      Math.floor(at / CHUNK_MS) !== Math.floor(chunk.t0 / CHUNK_MS) ||
      at - previous > INT2_MAX
    ) {
      chunk = {
        t0: at,
        n: 0,
        dt: [],
        columns: Object.fromEntries(keys.map((k) => [k, []])) as unknown as Record<K, number[]>,
      };
      chunks.push(chunk);
      previous = at;
    }
    chunk.n++;
    chunk.dt.push(at - previous);
    for (const k of keys) {
      chunk.columns[k].push(wide.includes(k) ? Math.round(sample[k]) : clampInt2(sample[k]));
    }
    previous = at;
  }
  return chunks;
}

/** Absolute sample times of a chunk, in epoch milliseconds. */
export function chunkTimes(chunk: { t0: string | number; dt: number[] }): number[] {
  let at = typeof chunk.t0 === "string" ? Date.parse(chunk.t0) : chunk.t0;
  return chunk.dt.map((d) => (at += d));
}
