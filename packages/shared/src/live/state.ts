import { z } from "zod";
import {
  DriverRefDto,
  MeetingSummaryDto,
  RaceControlDto,
  SessionKindDto,
  TeamRefDto,
  WeatherSampleDto,
} from "../api/dto.js";

// The live model, shared by the worker (which publishes), the API (which relays) and the web
// app (which draws). Unlike the REST contracts, instants here are epoch milliseconds: clocks
// compare them many times a second.

const int = z.number().int();
const intOrNull = int.nullable();

export const TrackStatusDto = z.enum(["clear", "yellow", "sc", "vsc", "red", "finished"]);

/** How a sector time compares: fastest of the session, the driver's own best, or neither. */
export const SectorTimeDto = z.object({
  ms: int,
  status: z.enum(["session", "personal", "slower"]),
});

export const LiveStintDto = z.object({
  number: int,
  compound: z.string().nullable(),
  lapStart: intOrNull,
  ageAtStart: intOrNull,
});

/** The part of a driver's state that timing events overwrite field by field. */
const TimingFields = z.object({
  position: intOrNull,
  gapToLeaderMs: intOrNull,
  gapToLeaderLaps: intOrNull,
  intervalMs: intOrNull,
  intervalLaps: intOrNull,
  /** The lap the driver is on, and when they started it. */
  lap: intOrNull,
  lapStartedAt: intOrNull,
  inPit: z.boolean(),
  retired: z.boolean(),
});

const three = <T extends z.ZodType>(item: T) => z.tuple([item, item, item]);

export const LiveDriverDto = TimingFields.extend({
  driverNumber: int,
  driver: DriverRefDto,
  team: TeamRefDto.nullable(),
  /** Latest time in each sector. Sector 1 clears the other two when a new lap reaches it. */
  sectors: three(SectorTimeDto.nullable()),
  bestSectors: three(intOrNull),
  /** The last sector line crossed: `sector` is 0, 1 or 2. */
  crossing: z.object({ sector: int, at: int }).nullable(),
  lastLapMs: intOrNull,
  bestLapMs: intOrNull,
  stint: LiveStintDto.nullable(),
});

export const LiveRaceControlDto = RaceControlDto.extend({ at: int });
export const LiveWeatherDto = WeatherSampleDto.extend({ at: int });

export const LiveStateDto = z.object({
  /** "replay" when a finished session is being broadcast because nothing is live. */
  mode: z.enum(["live", "replay"]),
  session: z.object({
    sessionKey: int,
    kind: SessionKindDto,
    name: z.string(),
    meeting: MeetingSummaryDto,
  }),
  /** Session time the state is valid for. In a replay this is in the past. */
  at: int,
  lap: z.object({ current: int, total: intOrNull }).nullable(),
  trackStatus: TrackStatusDto,
  weather: LiveWeatherDto.nullable(),
  best: z.object({
    lapMs: intOrNull,
    driverId: z.string().nullable(),
    sectors: three(intOrNull),
  }),
  drivers: z.record(z.string(), LiveDriverDto),
  /** Oldest first. */
  raceControl: z.array(LiveRaceControlDto),
});

export const LiveEventDto = z.discriminatedUnion("type", [
  /** Replaces everything: a new session, a restarted broadcast or a newly started API. */
  z.object({ type: z.literal("reset"), state: LiveStateDto }),
  TimingFields.partial().extend({ type: z.literal("timing"), driverId: z.string() }),
  z.object({ type: z.literal("lap"), driverId: z.string(), lapMs: int }),
  z.object({
    type: z.literal("sector"),
    driverId: z.string(),
    sector: int.min(0).max(2),
    ms: int,
    at: int,
  }),
  LiveStintDto.extend({ type: z.literal("stint"), driverId: z.string() }),
  z.object({ type: z.literal("race-control"), message: LiveRaceControlDto }),
  z.object({ type: z.literal("weather"), sample: LiveWeatherDto }),
  z.object({ type: z.literal("track-status"), status: TrackStatusDto }),
  z.object({ type: z.literal("lap-count"), current: int, total: intOrNull }),
]);

/** Events published together. `at` is the session time they bring the state up to. */
export const LiveBatchDto = z.object({ seq: int, at: int, events: z.array(LiveEventDto) });

/** `state` is null when nothing is being broadcast. */
export const LiveSnapshotDto = z.object({ seq: int, state: LiveStateDto.nullable() });

export type TrackStatus = z.infer<typeof TrackStatusDto>;
export type SectorTime = z.infer<typeof SectorTimeDto>;
export type LiveStint = z.infer<typeof LiveStintDto>;
export type LiveDriver = z.infer<typeof LiveDriverDto>;
export type LiveState = z.infer<typeof LiveStateDto>;
export type LiveEvent = z.infer<typeof LiveEventDto>;
export type LiveBatch = z.infer<typeof LiveBatchDto>;
export type LiveSnapshot = z.infer<typeof LiveSnapshotDto>;
