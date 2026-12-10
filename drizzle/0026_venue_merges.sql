CREATE TABLE "venue_merges" (
	"org_id" uuid NOT NULL,
	"from_key" text NOT NULL,
	"into_key" text NOT NULL,
	"from_name" text NOT NULL,
	"merged_by" uuid,
	"merged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_merges_org_id_from_key_pk" PRIMARY KEY("org_id","from_key")
);
--> statement-breakpoint
ALTER TABLE "venue_merges" ADD CONSTRAINT "venue_merges_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_merges" ADD CONSTRAINT "venue_merges_merged_by_users_id_fk" FOREIGN KEY ("merged_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_merges_into_idx" ON "venue_merges" USING btree ("org_id","into_key");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_merges TO luxel_app;--> statement-breakpoint
ALTER TABLE venue_merges ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY venue_merges_read ON venue_merges FOR SELECT USING (org_id = app.org_id() AND app.has_access('sales', 1));--> statement-breakpoint
CREATE POLICY venue_merges_write ON venue_merges FOR ALL USING (org_id = app.org_id() AND app.has_access('sales', 2)) WITH CHECK (org_id = app.org_id() AND app.has_access('sales', 2));
