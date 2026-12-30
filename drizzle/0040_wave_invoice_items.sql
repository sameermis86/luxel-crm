ALTER TABLE "wave_invoices" ADD COLUMN "items" jsonb;--> statement-breakpoint
ALTER TABLE "wave_invoices" ADD COLUMN "tax_total" numeric(12, 2);