CREATE SEQUENCE "public"."live_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "live_batches" (
	"seq" bigint PRIMARY KEY NOT NULL,
	"batch" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "live_batches" ENABLE ROW LEVEL SECURITY;