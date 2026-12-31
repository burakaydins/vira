CREATE TABLE "personal_accounts" (
	"team_id" text NOT NULL,
	"slack_user_id" text NOT NULL,
	"secret" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"code_hash" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "personal_accounts_team_id_slack_user_id_pk" PRIMARY KEY("team_id","slack_user_id")
);
