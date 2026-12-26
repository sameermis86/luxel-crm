ALTER TABLE "order_book" ADD COLUMN "deposit" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "order_book" ADD COLUMN "final_payment" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "order_book" ADD COLUMN "payment_method" text;