CREATE TABLE "wave_ledger_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"filename" text,
	"format" text NOT NULL,
	"date_from" date NOT NULL,
	"date_to" date NOT NULL,
	"status" text DEFAULT 'staging' NOT NULL,
	"amount_only" boolean DEFAULT false NOT NULL,
	"lines" integer DEFAULT 0 NOT NULL,
	"openings" jsonb,
	"summary" jsonb,
	"imported_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wave_ledger_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"day" date NOT NULL,
	"account" text NOT NULL,
	"wave_id" text,
	"type" text,
	"subtype" text,
	"description" text,
	"txn" text,
	"debit" numeric(12, 2) DEFAULT 0 NOT NULL,
	"credit" numeric(12, 2) DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wave_ledger_imports" ADD CONSTRAINT "wave_ledger_imports_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wave_ledger_imports" ADD CONSTRAINT "wave_ledger_imports_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wave_ledger_lines" ADD CONSTRAINT "wave_ledger_lines_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wave_ledger_lines" ADD CONSTRAINT "wave_ledger_lines_import_id_wave_ledger_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."wave_ledger_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wave_ledger_lines_day_idx" ON "wave_ledger_lines" USING btree ("org_id","day");--> statement-breakpoint
CREATE INDEX "wave_ledger_lines_import_idx" ON "wave_ledger_lines" USING btree ("import_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON wave_ledger_imports, wave_ledger_lines TO luxel_app;--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE wave_ledger_lines_id_seq TO luxel_app;--> statement-breakpoint
ALTER TABLE wave_ledger_imports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE wave_ledger_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY wave_ledger_imports_read ON wave_ledger_imports FOR SELECT USING (org_id = app.org_id() AND app.has_access('finance', 1));--> statement-breakpoint
CREATE POLICY wave_ledger_imports_write ON wave_ledger_imports FOR ALL USING (org_id = app.org_id() AND app.has_access('finance', 3)) WITH CHECK (org_id = app.org_id() AND app.has_access('finance', 3));--> statement-breakpoint
CREATE POLICY wave_ledger_lines_read ON wave_ledger_lines FOR SELECT USING (org_id = app.org_id() AND app.has_access('finance', 1));--> statement-breakpoint
CREATE POLICY wave_ledger_lines_write ON wave_ledger_lines FOR ALL USING (org_id = app.org_id() AND app.has_access('finance', 3)) WITH CHECK (org_id = app.org_id() AND app.has_access('finance', 3));
