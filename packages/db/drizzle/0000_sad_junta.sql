CREATE TYPE "public"."session_kind" AS ENUM('practice', 'qualifying', 'sprint_qualifying', 'sprint', 'race');--> statement-breakpoint
CREATE TYPE "public"."telemetry_status" AS ENUM('none', 'queued', 'hydrating', 'ready', 'failed', 'evicted');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "circuits" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"locality" text,
	"country" text,
	"lat" double precision,
	"lng" double precision,
	"outline" jsonb,
	"outline_length" double precision,
	"openf1_transform" jsonb
);
--> statement-breakpoint
ALTER TABLE "circuits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "drivers" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"nationality" text,
	"headshot_url" text
);
--> statement-breakpoint
ALTER TABLE "drivers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"colour" text
);
--> statement-breakpoint
ALTER TABLE "teams" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meetings" (
	"meeting_key" integer PRIMARY KEY NOT NULL,
	"season" integer NOT NULL,
	"round" integer,
	"name" text NOT NULL,
	"circuit_id" text,
	"date_start" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meetings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "session_entries" (
	"session_key" integer NOT NULL,
	"driver_number" integer NOT NULL,
	"driver_id" text NOT NULL,
	"team_id" text NOT NULL,
	CONSTRAINT "session_entries_session_key_driver_number_pk" PRIMARY KEY("session_key","driver_number")
);
--> statement-breakpoint
ALTER TABLE "session_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sessions" (
	"session_key" integer PRIMARY KEY NOT NULL,
	"meeting_key" integer NOT NULL,
	"kind" "session_kind" NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"telemetry_status" "telemetry_status" DEFAULT 'none' NOT NULL,
	"telemetry_bytes" integer DEFAULT 0 NOT NULL,
	"last_accessed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "weather_forecasts" (
	"meeting_key" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"temp_c" real,
	"rain_prob" real,
	"wind_kmh" real,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "weather_forecasts_meeting_key_at_pk" PRIMARY KEY("meeting_key","at")
);
--> statement-breakpoint
ALTER TABLE "weather_forecasts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "constructor_standings" (
	"season" integer NOT NULL,
	"round" integer NOT NULL,
	"team_id" text NOT NULL,
	"position" integer NOT NULL,
	"points" real NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "constructor_standings_season_round_team_id_pk" PRIMARY KEY("season","round","team_id")
);
--> statement-breakpoint
ALTER TABLE "constructor_standings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "driver_standings" (
	"season" integer NOT NULL,
	"round" integer NOT NULL,
	"driver_id" text NOT NULL,
	"position" integer NOT NULL,
	"points" real NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "driver_standings_season_round_driver_id_pk" PRIMARY KEY("season","round","driver_id")
);
--> statement-breakpoint
ALTER TABLE "driver_standings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "laps" (
	"session_key" integer NOT NULL,
	"driver_id" text NOT NULL,
	"lap_number" integer NOT NULL,
	"lap_ms" integer,
	"s1_ms" integer,
	"s2_ms" integer,
	"s3_ms" integer,
	"pit_out" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone,
	CONSTRAINT "laps_session_key_driver_id_lap_number_pk" PRIMARY KEY("session_key","driver_id","lap_number")
);
--> statement-breakpoint
ALTER TABLE "laps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pit_stops" (
	"session_key" integer NOT NULL,
	"driver_id" text NOT NULL,
	"lap_number" integer NOT NULL,
	"duration_ms" integer,
	"at" timestamp with time zone,
	CONSTRAINT "pit_stops_session_key_driver_id_lap_number_pk" PRIMARY KEY("session_key","driver_id","lap_number")
);
--> statement-breakpoint
ALTER TABLE "pit_stops" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "race_control" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_key" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"lap_number" integer,
	"category" text,
	"flag" text,
	"scope" text,
	"message" text
);
--> statement-breakpoint
ALTER TABLE "race_control" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "results" (
	"session_key" integer NOT NULL,
	"driver_id" text NOT NULL,
	"position" integer,
	"grid" integer,
	"status" text,
	"points" real,
	"time_ms" integer,
	"gap_ms" integer,
	CONSTRAINT "results_session_key_driver_id_pk" PRIMARY KEY("session_key","driver_id")
);
--> statement-breakpoint
ALTER TABLE "results" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stints" (
	"session_key" integer NOT NULL,
	"driver_id" text NOT NULL,
	"stint_number" integer NOT NULL,
	"compound" text,
	"lap_start" integer,
	"lap_end" integer,
	"tyre_age_at_start" integer,
	CONSTRAINT "stints_session_key_driver_id_stint_number_pk" PRIMARY KEY("session_key","driver_id","stint_number")
);
--> statement-breakpoint
ALTER TABLE "stints" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "timing_samples" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_key" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"driver_id" text NOT NULL,
	"position" integer,
	"gap_to_leader_ms" integer,
	"interval_ms" integer
);
--> statement-breakpoint
ALTER TABLE "timing_samples" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "weather" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_key" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"air_c" real,
	"track_c" real,
	"humidity" real,
	"wind_ms" real,
	"wind_dir" integer,
	"rainfall" boolean
);
--> statement-breakpoint
ALTER TABLE "weather" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "car_chunks" (
	"session_key" integer NOT NULL,
	"driver_id" text NOT NULL,
	"t0" timestamp with time zone NOT NULL,
	"n" integer NOT NULL,
	"speed" smallint[] NOT NULL,
	"throttle" smallint[] NOT NULL,
	"brake" smallint[] NOT NULL,
	"gear" smallint[] NOT NULL,
	"rpm" integer[] NOT NULL,
	"drs" smallint[] NOT NULL,
	CONSTRAINT "car_chunks_session_key_driver_id_t0_pk" PRIMARY KEY("session_key","driver_id","t0")
);
--> statement-breakpoint
ALTER TABLE "car_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "location_chunks" (
	"session_key" integer NOT NULL,
	"driver_id" text NOT NULL,
	"t0" timestamp with time zone NOT NULL,
	"n" integer NOT NULL,
	"xs" smallint[] NOT NULL,
	"ys" smallint[] NOT NULL,
	"dt" smallint[] NOT NULL,
	CONSTRAINT "location_chunks_session_key_driver_id_t0_pk" PRIMARY KEY("session_key","driver_id","t0")
);
--> statement-breakpoint
ALTER TABLE "location_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_favourites" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"driver_id" text,
	"team_id" text
);
--> statement-breakpoint
ALTER TABLE "user_favourites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ingestion_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"rows_written" integer DEFAULT 0 NOT NULL,
	"error" text,
	"params" jsonb
);
--> statement-breakpoint
ALTER TABLE "ingestion_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "unresolved_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_key" integer NOT NULL,
	"driver_number" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unresolved_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_circuit_id_circuits_id_fk" FOREIGN KEY ("circuit_id") REFERENCES "public"."circuits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_entries" ADD CONSTRAINT "session_entries_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_entries" ADD CONSTRAINT "session_entries_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_entries" ADD CONSTRAINT "session_entries_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_meeting_key_meetings_meeting_key_fk" FOREIGN KEY ("meeting_key") REFERENCES "public"."meetings"("meeting_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weather_forecasts" ADD CONSTRAINT "weather_forecasts_meeting_key_meetings_meeting_key_fk" FOREIGN KEY ("meeting_key") REFERENCES "public"."meetings"("meeting_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "constructor_standings" ADD CONSTRAINT "constructor_standings_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_standings" ADD CONSTRAINT "driver_standings_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "laps" ADD CONSTRAINT "laps_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "laps" ADD CONSTRAINT "laps_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pit_stops" ADD CONSTRAINT "pit_stops_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pit_stops" ADD CONSTRAINT "pit_stops_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_control" ADD CONSTRAINT "race_control_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stints" ADD CONSTRAINT "stints_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stints" ADD CONSTRAINT "stints_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timing_samples" ADD CONSTRAINT "timing_samples_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timing_samples" ADD CONSTRAINT "timing_samples_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weather" ADD CONSTRAINT "weather_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_chunks" ADD CONSTRAINT "car_chunks_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_chunks" ADD CONSTRAINT "car_chunks_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_chunks" ADD CONSTRAINT "location_chunks_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_chunks" ADD CONSTRAINT "location_chunks_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_favourites" ADD CONSTRAINT "user_favourites_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_favourites" ADD CONSTRAINT "user_favourites_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unresolved_entries" ADD CONSTRAINT "unresolved_entries_session_key_sessions_session_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("session_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_starts_at_idx" ON "sessions" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "sessions_meeting_key_idx" ON "sessions" USING btree ("meeting_key");--> statement-breakpoint
CREATE INDEX "constructor_standings_season_round_idx" ON "constructor_standings" USING btree ("season","round");--> statement-breakpoint
CREATE INDEX "driver_standings_season_round_idx" ON "driver_standings" USING btree ("season","round");--> statement-breakpoint
CREATE INDEX "race_control_session_at_idx" ON "race_control" USING btree ("session_key","at");--> statement-breakpoint
CREATE INDEX "timing_samples_session_at_idx" ON "timing_samples" USING btree ("session_key","at");--> statement-breakpoint
CREATE INDEX "weather_session_at_idx" ON "weather" USING btree ("session_key","at");