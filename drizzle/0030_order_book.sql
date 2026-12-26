CREATE TABLE "order_book" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"row" integer NOT NULL,
	"invoice_type" text,
	"invoice_number" text,
	"booked_on" date,
	"venue" text,
	"event_date" date NOT NULL,
	"client" text,
	"total" numeric(12, 2) NOT NULL,
	"net" numeric(12, 2),
	"balance" numeric(12, 2),
	"status" text,
	"sync_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_book_syncs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"source_file" text NOT NULL,
	"source_modified_at" timestamp with time zone,
	"latest_booked_on" date,
	"rows" integer NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_book" ADD CONSTRAINT "order_book_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_book_syncs" ADD CONSTRAINT "order_book_syncs_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_book_event_idx" ON "order_book" USING btree ("org_id","event_date");--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON order_book, order_book_syncs TO luxel_app;
--> statement-breakpoint
ALTER TABLE order_book ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE order_book_syncs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- read by anyone who can see Finance; written only by the token-protected sync endpoint, as the system (a mirror of OneDrive)
CREATE POLICY order_book_read ON order_book FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('finance', 1)));
--> statement-breakpoint
CREATE POLICY order_book_insert ON order_book FOR INSERT WITH CHECK (org_id = app.org_id() AND app.role() = 'system');
--> statement-breakpoint
CREATE POLICY order_book_delete ON order_book FOR DELETE USING (org_id = app.org_id() AND app.role() = 'system');
--> statement-breakpoint
CREATE POLICY order_book_syncs_read ON order_book_syncs FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('finance', 1)));
--> statement-breakpoint
CREATE POLICY order_book_syncs_insert ON order_book_syncs FOR INSERT WITH CHECK (org_id = app.org_id() AND app.role() = 'system');
