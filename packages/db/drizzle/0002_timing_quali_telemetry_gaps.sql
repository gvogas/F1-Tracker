ALTER TYPE "public"."run_status" ADD VALUE 'incomplete';--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "q1_ms" integer;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "q2_ms" integer;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "q3_ms" integer;--> statement-breakpoint
ALTER TABLE "timing_samples" ADD COLUMN "gap_to_leader_laps" integer;--> statement-breakpoint
ALTER TABLE "timing_samples" ADD COLUMN "interval_laps" integer;--> statement-breakpoint
ALTER TABLE "car_chunks" ADD COLUMN "dt" smallint[] NOT NULL;