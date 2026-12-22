import { z } from "zod";

// The REST contract for telemetry. See ../telemetry.ts for how samples are packed.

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
