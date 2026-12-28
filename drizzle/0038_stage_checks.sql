ALTER TYPE "public"."lead_event_type" ADD VALUE 'checklist_ticked';--> statement-breakpoint
CREATE TABLE "stage_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"item" text NOT NULL,
	"checked_by" uuid,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stage_checks" ADD CONSTRAINT "stage_checks_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_checks" ADD CONSTRAINT "stage_checks_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_checks" ADD CONSTRAINT "stage_checks_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stage_checks_uq" ON "stage_checks" USING btree ("lead_id","stage","item");--> statement-breakpoint
CREATE INDEX "stage_checks_lead" ON "stage_checks" USING btree ("lead_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON stage_checks TO luxel_app;
--> statement-breakpoint
ALTER TABLE stage_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY stage_checks_read ON stage_checks FOR SELECT USING (org_id = app.org_id() AND app.has_access('sales', 1));
--> statement-breakpoint
CREATE POLICY stage_checks_write ON stage_checks FOR ALL USING (org_id = app.org_id() AND app.has_access('sales', 2)) WITH CHECK (org_id = app.org_id() AND app.has_access('sales', 2));
