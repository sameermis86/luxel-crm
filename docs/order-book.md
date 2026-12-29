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


## Won check (after each sync)

Owner rule (2026-12-29): Won = Goodshuffle's "GSP Events - Contract Signed" / "GSP Events - Action Needed" calendars
(the Goodshuffle sync, which checks each feed's own name and ignores Setmore events; docs/goodshuffle.md) or a person.
The order list doesn't set Won. After each sync, `reconcileWon` (`src/server/won.ts`):

- moves back every Won the Setmore sync made (created as Won from a booking, or moved to Won via setmore), at any date,
  unless a person set it or Goodshuffle shows Signed / Action Needed: to the stage its meetings show. Timeline: via
  won_check;
- counts upcoming booked rows whose lead isn't Won (same event date; the row has the lead's last name or is just its or
  the partner's first name; `matchOrderRow`): a cross-check shown on Bookings, nothing changed;
- Bookings shows what the last check did.

History (2026-12-28): for a day the order list set Won and a one-time clean-up ran on all dates; 6 booked clients were
marked Won from the list then, and Wons made by the Goodshuffle sync were moved back to Proposal sent. Those Goodshuffle
leads go back to Won on the next Goodshuffle sync when their contract is on the GSP Contract Signed / Action Needed calendar.

Bookings → "Moved back from Won, not found on the order list" also suggests a **likely** row for each lead: a close
spelling within 2 days of its event (nickname/short form like Jess/Jessica, one typo, two in a long name; the last name,
or the first/partner name for a one-word row; `likelyRow` in `src/lib/won.ts`). A person checks it and clicks Mark Won.
Two equally likely rows = no suggestion.
