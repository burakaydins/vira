CREATE TABLE "actions" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"thread_key" text NOT NULL,
	"requester" text NOT NULL,
	"tool" text NOT NULL,
	"input" jsonb NOT NULL,
	"preview" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"team_id" text NOT NULL,
	"kind" text NOT NULL,
	"secret" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "connections_team_id_kind_pk" PRIMARY KEY("team_id","kind")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"thread_key" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "members" (
	"team_id" text NOT NULL,
	"slack_user_id" text NOT NULL,
	"is_admin" boolean DEFAULT false NOT NULL,
	"can_reply_reviews" boolean DEFAULT false NOT NULL,
	CONSTRAINT "members_team_id_slack_user_id_pk" PRIMARY KEY("team_id","slack_user_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"hash" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"slack_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"bot_token" text NOT NULL,
	"anthropic_key" text,
	"model" text NOT NULL,
	"input_usd_per_mtok" numeric NOT NULL,
	"output_usd_per_mtok" numeric NOT NULL,
	"cache_read_usd_per_mtok" numeric NOT NULL,
	"monthly_limit_usd" numeric NOT NULL
);
--> statement-breakpoint
CREATE TABLE "threads" (
	"team_id" text NOT NULL,
	"thread_key" text NOT NULL,
	"fingerprint" text DEFAULT '' NOT NULL,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "threads_team_id_thread_key_pk" PRIMARY KEY("team_id","thread_key")
);
--> statement-breakpoint
CREATE TABLE "usage" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"cost_usd" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "jobs_status" ON "jobs" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "usage_team_time" ON "usage" USING btree ("team_id","created_at");