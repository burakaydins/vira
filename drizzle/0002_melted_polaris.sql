ALTER TABLE "teams" ADD COLUMN "provider" text DEFAULT 'anthropic' NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "gemini_key" text;