ALTER TABLE "actions" ADD COLUMN "result" text;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN "reported" boolean DEFAULT false NOT NULL;