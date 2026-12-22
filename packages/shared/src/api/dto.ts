import { z } from "zod";

// Response contracts of apps/api, and the types apps/web reads them with.
// Instants are ISO 8601 UTC strings; durations and gaps are integer milliseconds.

const int = z.number().int();
const intOrNull = int.nullable();
const numOrNull = z.number().nullable();
const textOrNull = z.string().nullable();
const instant = z.iso.datetime();

export const ApiErrorDto = z.object({
  statusCode: int,
  error: z.string(),
  message: z.string(),
});

// ---- Shared pieces

export const DriverRefDto = z.object({
  id: z.string(),
  code: textOrNull,
  firstName: z.string(),
  lastName: z.string(),
  headshotUrl: textOrNull,
});

export const TeamRefDto = z.object({
  id: z.string(),
  name: z.string(),
  colour: textOrNull,
});

export const SessionKindDto = z.enum([
  "practice",
  "qualifying",
  "sprint_qualifying",
  "sprint",
  "race",
]);

export const SessionSummaryDto = z.object({
  sessionKey: int,
  kind: SessionKindDto,
  name: z.string(),
  startsAt: instant,
  endsAt: instant,
});

/** `round` is null for pre-season testing and cancelled meetings. */
export const MeetingSummaryDto = z.object({
  meetingKey: int,
  season: int,
  round: intOrNull,
  name: z.string(),
});

/** `outline` is a closed line on a 0–1000 plane, north up. */
export const CircuitDto = z.object({
  id: z.string(),
  name: z.string(),
  locality: textOrNull,
  country: textOrNull,
  outline: z.array(z.tuple([z.number(), z.number()])).nullable(),
});

export const ForecastHourDto = z.object({
  at: instant,
  tempC: numOrNull,
  rainProb: numOrNull,
  windKmh: numOrNull,
});

// ---- GET /api/calendar/:season

export const CalendarDto = z.object({
  season: int,
  meetings: z.array(
    MeetingSummaryDto.extend({
      dateStart: instant,
      circuit: CircuitDto.nullable(),
      sessions: z.array(SessionSummaryDto),
      forecast: z.array(ForecastHourDto),
    }),
  ),
});

// ---- GET /api/sessions/:sessionKey and its sub-resources

export const SessionDetailDto = SessionSummaryDto.extend({
  telemetryStatus: z.enum(["none", "queued", "hydrating", "ready", "failed", "evicted"]),
  meeting: MeetingSummaryDto,
  circuit: CircuitDto.nullable(),
  /** Where the lap starts along the outline, once GPS has shown it. */
  start: z.object({ fraction: z.number(), reversed: z.boolean() }).nullable(),
  entries: z.array(z.object({ driverNumber: int, driver: DriverRefDto, team: TeamRefDto })),
});

export const LapDto = z.object({
  driverId: z.string(),
  lapNumber: int,
  lapMs: intOrNull,
  s1Ms: intOrNull,
  s2Ms: intOrNull,
  s3Ms: intOrNull,
  pitOut: z.boolean(),
  startedAt: instant.nullable(),
});

export const StintDto = z.object({
  driverId: z.string(),
  stintNumber: int,
  compound: textOrNull,
  lapStart: intOrNull,
  lapEnd: intOrNull,
  tyreAgeAtStart: intOrNull,
});

export const PitStopDto = z.object({
  driverId: z.string(),
  lapNumber: int,
  durationMs: intOrNull,
  at: instant.nullable(),
});

export const RaceControlDto = z.object({
  at: instant,
  lapNumber: intOrNull,
  category: textOrNull,
  flag: textOrNull,
  scope: textOrNull,
  message: textOrNull,
});

export const WeatherSampleDto = z.object({
  at: instant,
  airC: numOrNull,
  trackC: numOrNull,
  humidity: numOrNull,
  windMs: numOrNull,
  windDir: intOrNull,
  rainfall: z.boolean().nullable(),
});

/**
 * `gapMs` is the gap to the winner, for cars that finished a race or sprint on the lead lap.
 * q1Ms–q3Ms are set for qualifying only.
 */
export const ResultDto = z.object({
  position: intOrNull,
  driver: DriverRefDto,
  team: TeamRefDto.nullable(),
  grid: intOrNull,
  status: textOrNull,
  points: numOrNull,
  timeMs: intOrNull,
  gapMs: intOrNull,
  q1Ms: intOrNull,
  q2Ms: intOrNull,
  q3Ms: intOrNull,
});

/** A driver's full tower state at `at`. Lapped cars have `*Laps` set and `*Ms` null. */
export const TimingSampleDto = z.object({
  at: instant,
  driverId: z.string(),
  position: intOrNull,
  gapToLeaderMs: intOrNull,
  gapToLeaderLaps: intOrNull,
  intervalMs: intOrNull,
  intervalLaps: intOrNull,
});

/**
 * Samples with from <= at < to, so back-to-back windows never overlap. `initial` is each
 * driver's state just before `from`: what a tower shows after seeking there.
 */
export const TimingWindowDto = z.object({
  initial: z.array(TimingSampleDto),
  samples: z.array(TimingSampleDto),
});

// ---- GET /api/standings/:season/drivers|constructors

const StandingDto = z.object({
  position: int,
  points: z.number(),
  wins: int,
  /** One item per round so far, oldest first. */
  history: z.array(z.object({ round: int, position: int, points: z.number() })),
});

/** `round` is the latest round included, or null before the first one. */
export const DriverStandingsDto = z.object({
  season: int,
  round: intOrNull,
  standings: z.array(StandingDto.extend({ driver: DriverRefDto, team: TeamRefDto.nullable() })),
});

export const ConstructorStandingsDto = z.object({
  season: int,
  round: intOrNull,
  standings: z.array(StandingDto.extend({ team: TeamRefDto })),
});

// ---- GET /api/standings/:season/races

/** Every race with results so far, for the driver-by-race matrix. */
export const SeasonRacesDto = z.object({
  season: int,
  races: z.array(
    z.object({
      sessionKey: int,
      meeting: MeetingSummaryDto,
      results: z.array(
        z.object({
          driverId: z.string(),
          position: intOrNull,
          status: textOrNull,
          points: numOrNull,
        }),
      ),
    }),
  ),
});

// ---- GET /api/drivers/:driverId

const TotalsDto = z.object({
  /** Races started. Wins, podiums and poles exclude sprints; points include them. */
  races: int,
  wins: int,
  podiums: int,
  poles: int,
  points: z.number(),
  dnfs: int,
});

const ChampionshipDto = z.object({ position: int, points: z.number(), wins: int });

/** Totals cover the seasons we hold data for, not the driver's whole career. */
export const DriverProfileDto = z.object({
  driver: DriverRefDto.extend({ nationality: textOrNull }),
  team: TeamRefDto.nullable(),
  since: int,
  totals: TotalsDto,
  /** Newest first. */
  seasons: z.array(
    z.object({
      season: int,
      team: TeamRefDto.nullable(),
      championship: ChampionshipDto.nullable(),
    }),
  ),
});

// ---- GET /api/drivers/:driverId/seasons/:season

const HeadToHeadDto = z.object({ won: int, lost: int });

export const DriverSeasonDto = z.object({
  season: int,
  driver: DriverRefDto,
  team: TeamRefDto.nullable(),
  championship: ChampionshipDto.nullable(),
  stats: TotalsDto.extend({
    /** Over classified finishes. */
    avgFinish: numOrNull,
    /** Excludes pit-lane starts. */
    avgGrid: numOrNull,
  }),
  rounds: z.array(
    z.object({
      meeting: MeetingSummaryDto,
      qualifying: z.object({ sessionKey: int, position: intOrNull }).nullable(),
      sprint: z
        .object({ sessionKey: int, position: intOrNull, points: numOrNull, status: textOrNull })
        .nullable(),
      race: z
        .object({
          sessionKey: int,
          grid: intOrNull,
          position: intOrNull,
          points: numOrNull,
          status: textOrNull,
        })
        .nullable(),
    }),
  ),
  /** Races count only when both drivers were classified. */
  teammates: z.array(
    z.object({ driver: DriverRefDto, qualifying: HeadToHeadDto, race: HeadToHeadDto }),
  ),
});

// ---- GET /api/home

const HomeSessionDto = SessionSummaryDto.extend({
  meeting: MeetingSummaryDto,
  circuit: CircuitDto.nullable(),
});

export const HomeDto = z.object({
  /** The session running now, if any. */
  live: HomeSessionDto.nullable(),
  next: HomeSessionDto.extend({ forecast: z.array(ForecastHourDto) }).nullable(),
  leaders: z
    .object({
      season: int,
      round: int,
      drivers: z.array(
        ChampionshipDto.extend({ driver: DriverRefDto, team: TeamRefDto.nullable() }),
      ),
      constructors: z.array(ChampionshipDto.extend({ team: TeamRefDto })),
    })
    .nullable(),
  latestRace: z
    .object({
      session: HomeSessionDto,
      podium: z.array(ResultDto),
      /** The closest finishes between consecutive cars, tightest first. */
      battles: z.array(
        z.object({ position: int, ahead: ResultDto, behind: ResultDto, gapMs: int }),
      ),
    })
    .nullable(),
});

/** A Jolpica id such as `max_verstappen`, as accepted from clients. */
export const EntityId = z.string().regex(/^[\w-]{1,100}$/);

// ---- GET, PUT /api/me/favourites

export const FavouritesDto = z.object({
  driverId: EntityId.nullable(),
  teamId: EntityId.nullable(),
});

export type ApiError = z.infer<typeof ApiErrorDto>;
export type DriverRef = z.infer<typeof DriverRefDto>;
export type TeamRef = z.infer<typeof TeamRefDto>;
export type SessionSummary = z.infer<typeof SessionSummaryDto>;
export type MeetingSummary = z.infer<typeof MeetingSummaryDto>;
export type Circuit = z.infer<typeof CircuitDto>;
export type ForecastHour = z.infer<typeof ForecastHourDto>;
export type Calendar = z.infer<typeof CalendarDto>;
export type SessionDetail = z.infer<typeof SessionDetailDto>;
export type Lap = z.infer<typeof LapDto>;
export type Stint = z.infer<typeof StintDto>;
export type PitStop = z.infer<typeof PitStopDto>;
export type RaceControlMessage = z.infer<typeof RaceControlDto>;
export type WeatherSample = z.infer<typeof WeatherSampleDto>;
export type Result = z.infer<typeof ResultDto>;
export type TimingSample = z.infer<typeof TimingSampleDto>;
export type TimingWindow = z.infer<typeof TimingWindowDto>;
export type DriverStandings = z.infer<typeof DriverStandingsDto>;
export type ConstructorStandings = z.infer<typeof ConstructorStandingsDto>;
export type SeasonRaces = z.infer<typeof SeasonRacesDto>;
export type DriverProfile = z.infer<typeof DriverProfileDto>;
export type DriverSeason = z.infer<typeof DriverSeasonDto>;
export type Home = z.infer<typeof HomeDto>;
export type Favourites = z.infer<typeof FavouritesDto>;
