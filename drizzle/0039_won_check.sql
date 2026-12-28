ALTER TABLE "order_book_syncs" ADD COLUMN "won_check" jsonb;--> statement-breakpoint
GRANT UPDATE (won_check) ON order_book_syncs TO luxel_app;
--> statement-breakpoint
CREATE POLICY order_book_syncs_won_check ON order_book_syncs FOR UPDATE USING (org_id = app.org_id() AND app.role() = 'system') WITH CHECK (org_id = app.org_id() AND app.role() = 'system');
