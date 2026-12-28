# Bookings: the master order list from OneDrive

**Source of truth:** the "Luxel Orders" workbook in OneDrive, `Desktop/Luxe/002 Quotes Sales and Proposals/01. 2026 Order List and Client Tracking/`, sheet **Orders 2026** (raw rows; never the pivot sheets). When several versions exist, the newest by timestamp wins (`Old versions/` is history). OneDrive is read only: nothing in the app or the sync ever writes there.

**How it flows**
1. A scheduled Claude session (daily) reads the newest workbook through the Microsoft 365 connector.
2. `scripts/order-book-from-onedrive.py <connector text> "<file name>"` turns the sheet into JSON: Invoice and Proforma rows with an event date and a positive total; Quote rows and rows without an event date are skipped and counted.
3. It posts to `POST /api/finance/order-book` with header `x-luxel-sync-token` (= `ORDERS_SYNC_TOKEN` in Vercel, 32+ chars). The session reads the value at run time with `scripts/orders-sync-token.sh` (Vercel API through the session's Vercel credential), so it is never stored or shown; rotate it by changing it in Vercel and redeploying. Zod-validated; one transaction replaces the whole mirror (`order_book`) and logs the run (`order_book_syncs`, plus `audit_log` `finance.order_book_sync`).
4. `/finance/bookings` shows totals by event year (incl. HST, before HST, still owed) and by month for a chosen year, with the source file, sync time and newest booking date.

**Access:** read needs Finance view (RLS `has_access('finance',1)`); only the system role (the endpoint) can insert or delete. Client names are stored for later drill-downs but the page shows totals only.

**Leadership view (top of /finance/bookings, `src/lib/order-book.ts`)**
- Booked this year (by booked date, all event years); monthly pace = average of the last 3 full months; annual run rate = that × 12, next to the actual last 12 months.
- Next 90 days on the books (events, value, still to collect); typical and average booking (last 12 months); median lead time and the share booked 6+ months out.
- Cash to collect by event month (next 6 months), busy dates (2+ events on a day; capacity), top venues by share of upcoming value (venue spellings merged).
- No "vs last year" yet: this workbook tracks orders for 2026 events onward, so last year's bookings are mostly not in it. Add it once a full prior year is in the master list.

**Reconcile (`/finance/reconcile`, `src/lib/reconcile.ts`)**
- Recorded payments come from the master list's Deposit (the second "Deposit" column, after "Payment"), Final Payment and Payment method columns.
- Bank deposits come from uploaded Wave transactions (Profit & cash): debits to bank accounts (`CASH_AND_BANK`, or an unknown subtype with a bank-like name) in finished imports, minus transfers between Luxel's own accounts (same transaction credits another bank account).
- A payment matches one deposit of the same amount (±$1) inside its window: deposit −14 to +45 days around the booked date; final payment −75 to +21 days around the event. A client name in the bank description wins ties, then the closer date; each deposit is used once. Cash is counted but never expected in the bank. Only payments whose window overlaps the uploaded bank period are judged.
- Also lists orders whose own numbers don't add up (deposit + final + balance ≠ total, ±$1).
- Read only: fixes happen in the OneDrive order list or in Wave.


## Won comes from this list

Owner rule (2026-12-28): a lead is Won only when its client is on this list, or a person marks it Won. After each sync,
`reconcileWon` (`src/server/won.ts`):

- matches each booked row to one lead: same event date and name (Goodshuffle's matcher, exact date); two possible leads
  or none = no match, counted as "booked rows with no matching lead";
- marks the matched lead Won through `updateLead` (timeline: via order_list, with the invoice number);
- leaves a matched lead that a person marked Lost alone and lists it;
- only looks at events from today on (owner: past 2025/2026 events don't matter); past events are never marked or listed;
- lists Wons made by a sync (not a person, not the team's tracker import) whose client isn't on the list. Bookings → Won check shows them; an owner moves them back to the stage they were
  at before (or Proposal sent / Contacted). Nothing is un-won automatically: "Orders 2026" holds bookings made in 2026,
  so a client booked in 2025 can be real and missing from it.
