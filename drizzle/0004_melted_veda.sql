CREATE TABLE "github_users" (
	"team_id" text NOT NULL,
	"slack_user_id" text NOT NULL,
	"login" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"code_hash" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "github_users_team_id_slack_user_id_pk" PRIMARY KEY("team_id","slack_user_id")
);
