CREATE TABLE "floral_flowers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"supplier" text,
	"pack_size" numeric DEFAULT 1 NOT NULL,
	"unit" text DEFAULT 'stem' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "floral_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"ops_item_id" uuid,
	"area" text,
	"name" text NOT NULL,
	"quantity" numeric DEFAULT 1 NOT NULL,
	"recipe_id" uuid,
	"stems" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"instructions" text,
	"source" text DEFAULT 'auto' NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"removed_at" timestamp with time zone,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "floral_ordered" (
	"org_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"flower" text NOT NULL,
	"ordered" numeric,
	"supplier" text,
	"note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "floral_ordered_org_id_week_start_flower_pk" PRIMARY KEY("org_id","week_start","flower")
);
--> statement-breakpoint
CREATE TABLE "floral_recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"description" text,
	"match" text[] DEFAULT '{}'::text[] NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"per_foot" boolean DEFAULT false NOT NULL,
	"stems" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "floral_flowers" ADD CONSTRAINT "floral_flowers_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_lines" ADD CONSTRAINT "floral_lines_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_lines" ADD CONSTRAINT "floral_lines_event_id_ops_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."ops_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_lines" ADD CONSTRAINT "floral_lines_ops_item_id_ops_items_id_fk" FOREIGN KEY ("ops_item_id") REFERENCES "public"."ops_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_lines" ADD CONSTRAINT "floral_lines_recipe_id_floral_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."floral_recipes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_lines" ADD CONSTRAINT "floral_lines_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_ordered" ADD CONSTRAINT "floral_ordered_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_ordered" ADD CONSTRAINT "floral_ordered_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floral_recipes" ADD CONSTRAINT "floral_recipes_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "floral_flowers_org_name" ON "floral_flowers" USING btree ("org_id","name");--> statement-breakpoint
CREATE INDEX "floral_lines_event" ON "floral_lines" USING btree ("org_id","event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "floral_lines_ops_item" ON "floral_lines" USING btree ("ops_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "floral_recipes_org_name" ON "floral_recipes" USING btree ("org_id","name");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON floral_flowers, floral_recipes, floral_lines, floral_ordered TO luxel_app;
--> statement-breakpoint
ALTER TABLE floral_flowers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE floral_recipes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE floral_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE floral_ordered ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Floral module gate: view to read; edit to change lines and what was ordered; manage for the catalog and recipes. The system role (Goodshuffle sync, seeding) may write lines and seed the library.
CREATE POLICY floral_flowers_read ON floral_flowers FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 1)));
--> statement-breakpoint
CREATE POLICY floral_flowers_write ON floral_flowers FOR ALL USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 3))) WITH CHECK (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 3)));
--> statement-breakpoint
CREATE POLICY floral_recipes_read ON floral_recipes FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 1)));
--> statement-breakpoint
CREATE POLICY floral_recipes_write ON floral_recipes FOR ALL USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 3))) WITH CHECK (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 3)));
--> statement-breakpoint
CREATE POLICY floral_lines_read ON floral_lines FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 1)));
--> statement-breakpoint
CREATE POLICY floral_lines_write ON floral_lines FOR ALL USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 2))) WITH CHECK (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 2)));
--> statement-breakpoint
CREATE POLICY floral_ordered_read ON floral_ordered FOR SELECT USING (org_id = app.org_id() AND (app.role() = 'system' OR app.has_access('floral', 1)));
--> statement-breakpoint
CREATE POLICY floral_ordered_write ON floral_ordered FOR ALL USING (org_id = app.org_id() AND app.has_access('floral', 2)) WITH CHECK (org_id = app.org_id() AND app.has_access('floral', 2));
