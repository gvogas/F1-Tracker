import { z } from "zod";

// Row schemas allow unknown extra keys (loose) and model nulls as observed in real data.
const num = z.number();
const numOrNull = z.number().nullable();
// OpenF1 gaps are seconds, null for the leader, or a string such as "+1 LAP".
const gap = z.union([z.number(), z.string(), z.null()]);

export const OpenF1MeetingRow = z.looseObject({
  meeting_key: num,
  meeting_name: z.string(),
  meeting_official_name: z.string(),
  location: z.string(),
  country_key: num,
  country_code: z.string(),
  country_name: z.string(),
  circuit_key: num,
  circuit_short_name: z.string(),
  date_start: z.string(),
  gmt_offset: z.string(),
  year: num,
});
export const OpenF1Meeting = z.array(OpenF1MeetingRow);

export const OpenF1SessionRow = z.looseObject({
  session_key: num,
  session_type: z.string(),
  session_name: z.string(),
  date_start: z.string(),
  date_end: z.string(),
  meeting_key: num,
  circuit_key: num,
  circuit_short_name: z.string(),
  country_key: num,
  country_code: z.string(),
  country_name: z.string(),
  location: z.string(),
  gmt_offset: z.string(),
  year: num,
});
export const OpenF1Session = z.array(OpenF1SessionRow);

export const OpenF1DriverRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  broadcast_name: z.string(),
  full_name: z.string(),
  name_acronym: z.string(),
  team_name: z.string().nullable(),
  team_colour: z.string().nullable(),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  headshot_url: z.string().nullable(),
  country_code: z.string().nullable(),
});
export const OpenF1Driver = z.array(OpenF1DriverRow);

export const OpenF1LapRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  lap_number: num,
  date_start: z.string().nullable(),
  lap_duration: numOrNull,
  duration_sector_1: numOrNull,
  duration_sector_2: numOrNull,
  duration_sector_3: numOrNull,
  i1_speed: numOrNull,
  i2_speed: numOrNull,
  st_speed: numOrNull,
  is_pit_out_lap: z.boolean(),
  segments_sector_1: z.array(numOrNull).nullable(),
  segments_sector_2: z.array(numOrNull).nullable(),
  segments_sector_3: z.array(numOrNull).nullable(),
});
export const OpenF1Lap = z.array(OpenF1LapRow);

export const OpenF1StintRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  stint_number: num,
  lap_start: numOrNull,
  lap_end: numOrNull,
  compound: z.string().nullable(),
  tyre_age_at_start: numOrNull,
});
export const OpenF1Stint = z.array(OpenF1StintRow);

export const OpenF1PitRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  date: z.string(),
  lap_number: numOrNull,
  pit_duration: numOrNull,
  lane_duration: numOrNull.optional(),
  stop_duration: numOrNull.optional(),
});
export const OpenF1Pit = z.array(OpenF1PitRow);

export const OpenF1IntervalRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  date: z.string(),
  gap_to_leader: gap,
  interval: gap,
});
export const OpenF1Interval = z.array(OpenF1IntervalRow);

/** One row per driver at the start of a session, then one per position change. */
export const OpenF1PositionRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  date: z.string(),
  position: numOrNull,
});
export const OpenF1Position = z.array(OpenF1PositionRow);

export const OpenF1RaceControlRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  date: z.string(),
  driver_number: numOrNull,
  lap_number: numOrNull,
  category: z.string(),
  flag: z.string().nullable(),
  scope: z.string().nullable(),
  sector: numOrNull,
  qualifying_phase: z.union([z.number(), z.string(), z.null()]).optional(),
  message: z.string(),
});
export const OpenF1RaceControl = z.array(OpenF1RaceControlRow);

export const OpenF1WeatherRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  date: z.string(),
  air_temperature: numOrNull,
  track_temperature: numOrNull,
  humidity: numOrNull,
  pressure: numOrNull,
  rainfall: numOrNull,
  wind_direction: numOrNull,
  wind_speed: numOrNull,
});
export const OpenF1Weather = z.array(OpenF1WeatherRow);

export const OpenF1LocationRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  date: z.string(),
  x: num,
  y: num,
  z: num,
});
export const OpenF1Location = z.array(OpenF1LocationRow);

export const OpenF1CarDataRow = z.looseObject({
  meeting_key: num,
  session_key: num,
  driver_number: num,
  date: z.string(),
  speed: numOrNull,
  rpm: numOrNull,
  n_gear: numOrNull,
  throttle: numOrNull,
  brake: numOrNull,
  drs: numOrNull,
});
export const OpenF1CarData = z.array(OpenF1CarDataRow);
