ALTER TABLE "floral_flowers" ADD COLUMN "cost_per_unit" numeric;--> statement-breakpoint
ALTER TABLE "floral_flowers" ADD COLUMN "lead_days" integer DEFAULT 4 NOT NULL;