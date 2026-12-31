CREATE TABLE "mcp_servers" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"secret" text NOT NULL,
	"tools" jsonb NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_team_name" ON "mcp_servers" USING btree ("team_id","name");