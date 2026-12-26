# Bookings: the master order list from OneDrive

**Source of truth:** the "Luxel Orders" workbook in OneDrive, `Desktop/Luxe/002 Quotes Sales and Proposals/01. 2026 Order List and Client Tracking/`, sheet **Orders 2026** (raw rows; never the pivot sheets). When several versions exist, the newest by timestamp wins (`Old versions/` is history). OneDrive is read only: nothing in the app or the sync ever writes there.

**How it flows**
1. A scheduled Claude session (daily) reads the newest workbook through the Microsoft 365 connector.
2. `scripts/order-book-from-onedrive.py <connector text> "<file name>"` turns the sheet into JSON: Invoice and Proforma rows with an event date and a positive total; Quote rows and rows without an event date are skipped and counted.
3. It posts to `POST /api/finance/order-book` with header `x-luxel-sync-token` (= `ORDERS_SYNC_TOKEN` in Vercel, 32+ chars; the session's proxy adds it). Zod-validated; one transaction replaces the whole mirror (`order_book`) and logs the run (`order_book_syncs`, plus `audit_log` `finance.order_book_sync`).
4. `/finance/bookings` shows totals by event year (incl. HST, before HST, still owed) and by month for a chosen year, with the source file, sync time and newest booking date.

**Access:** read needs Finance view (RLS `has_access('finance',1)`); only the system role (the endpoint) can insert or delete. Client names are stored for later drill-downs but the page shows totals only.
