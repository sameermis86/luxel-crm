CREATE TABLE "floral_event_notes" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"notes" text,
	"source_file" text,
	"invoice_date" date,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "floral_lines" ADD COLUMN "source_key" text;--> statement-breakpoint
ALTER TABLE "floral_event_notes" ADD CONSTRAINT "floral_event_notes_event_id_ops_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."ops_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_event_notes" ADD CONSTRAINT "floral_event_notes_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "floral_lines_source_key" ON "floral_lines" USING btree ("event_id","source_key");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON floral_event_notes TO luxel_app;
--> statement-breakpoint
ALTER TABLE floral_event_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY floral_event_notes_read ON floral_event_notes FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 1)));
--> statement-breakpoint
CREATE POLICY floral_event_notes_write ON floral_event_notes FOR ALL USING (org_id = app.org_id() AND app.role() = 'system') WITH CHECK (org_id = app.org_id() AND app.role() = 'system');
