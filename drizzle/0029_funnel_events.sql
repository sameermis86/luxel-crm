CREATE TABLE "funnel_events" (
	"org_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"session" text NOT NULL,
	"event" text NOT NULL,
	"step" text DEFAULT '' NOT NULL,
	"context" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "funnel_events_org_id_tool_session_event_step_pk" PRIMARY KEY("org_id","tool","session","event","step")
);
--> statement-breakpoint
ALTER TABLE "funnel_events" ADD CONSTRAINT "funnel_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "funnel_events_created_idx" ON "funnel_events" USING btree ("org_id","tool","created_at");--> statement-breakpoint
GRANT SELECT, INSERT ON funnel_events TO luxel_app;
--> statement-breakpoint
ALTER TABLE funnel_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- written only by the public /api/track endpoint, as the system; never updated or deleted by the app
CREATE POLICY funnel_events_insert ON funnel_events FOR INSERT WITH CHECK (org_id = app.org_id() AND app.role() = 'system');
--> statement-breakpoint
-- anonymous counts, read on Insights by anyone who can see Sales
CREATE POLICY funnel_events_read ON funnel_events FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('sales', 1)));
