CREATE TABLE "integration_tokens" (
	"org_id" uuid NOT NULL,
	"key" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_tokens_org_id_key_pk" PRIMARY KEY("org_id","key")
);
--> statement-breakpoint
ALTER TABLE "integration_tokens" ADD CONSTRAINT "integration_tokens_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_tokens TO luxel_app;
--> statement-breakpoint
ALTER TABLE integration_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- background syncs only: no signed-in person (not even an owner) reads cached API tokens
CREATE POLICY integration_tokens_system ON integration_tokens FOR ALL USING (org_id = app.org_id() AND app.role() = 'system') WITH CHECK (org_id = app.org_id() AND app.role() = 'system');
