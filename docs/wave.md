# Wave (accounting) sync

Read-only: Wave invoices are copied into `wave_invoices` on every scheduled sync (full re-read, so edits and
deletions in Wave show up) and matched to a Finance contract by the Goodshuffle project number on the invoice
(PO/SO number first, then title, subheading, memo; `findProject` in `src/lib/wave.ts`). Nothing is created or
changed in Wave.

Finance shows: invoiced in Wave for the year (by invoice date; drafts don't count), "Invoiced in Wave" per contract
(sum of its non-draft invoices, or *Not invoiced*), and Wave invoices without a known project number.
Amounts still due are on Finance → Receivables (below).

## Connecting
1. In Wave, open the developer portal (Settings → Integrations → Developer / developer.waveapps.com), create an
   application and generate a **Full Access Token** for your own business.
2. Vercel → luxel-crm → Settings → Environment Variables (Production): `WAVE_ACCESS_TOKEN` (Sensitive).
   If the Wave login has more than one business, also `WAVE_BUSINESS_ID` (the sync error lists the names).
3. Redeploy. The first sync runs within 15 minutes; `POST /api/cron/wix-sync?only=wave` runs just this step.

API: GraphQL `https://gql.waveapps.com/graphql/public`, `Authorization: Bearer <token>`.
To match invoices, put the Goodshuffle project number in the invoice's PO/SO number field in Wave.

## Accounts, balances and daily snapshots
Wave's public API can read accounts (with current balances), customers, vendors, products, sales taxes,
invoices and estimates, but **not transactions** (only `moneyTransactionCreate` exists) and no reports.
So every sync copies the chart of accounts into `wave_accounts` (type, subtype, balance) and keeps one row per
account per day in `wave_balance_snapshots` (Toronto date; the day's last sync wins). Finance → "Balances from
Wave" shows today's balance-sheet groups (Wave's internal TRANSFERS accounts hidden), the change since the
snapshots ~7 and ~30 days back, and the daily cash & bank trend. History starts the day snapshots began.
`?inspect=wave` on the cron endpoint lists what Wave's API exposes (names only).

## Profit & cash (transactions uploaded as CSV)

Wave's public API has no transaction query, so the P&L and cash flow come from a CSV export.
**Finance → Profit & cash → Upload from Wave** (Finance: manage):

1. In Wave: Reports → Account Transactions (General Ledger), dates (e.g. Jan 1 to today), All accounts → Export → CSV.
2. Choose the file: it's read in the browser (`parseLedger` in `src/lib/ledger.ts`) and a preview shows dates, lines,
   income and net profit, and any accounts that don't match Wave's chart of accounts. Check them against Wave's P&L.
3. Upload: sent in chunks (start → lines → finish, `src/server/ledger.ts`). Finishing replaces earlier lines for the
   same dates in one transaction and writes `finance.wave_transactions_imported` to the audit log. Unfinished uploads
   are never read and are dropped after a day.

Also accepted: a flat transactions export with an account column on every row (Debit/Credit or one signed Amount
column; with one column, the sign is fixed on finish so income comes out as credits).

Report (`ledgerReport`): accounts are classified by matching names to `wave_accounts` (type/subtype), else the file's
own Account Type text. P&L by month (income, cost of goods sold → gross profit, other expenses → net profit); cash
flow = money in/out of CASH_AND_BANK accounts, with same-day equal transfers between two bank accounts cancelled;
month-end bank balance from the report's starting balances, or walked back from the daily Wave snapshot on the
upload's last day. Balance sheet = live balances from the API (same component as the overview).

## Receivables (Finance → Receivables)

What clients still owe, from two sources (`financeReceivables` in `src/server/finance.ts`):
- **Wave invoices** with an amount due (not drafts, not PAID), aged by due date: not yet due, 1–30, 31–60, 61–90, 90+ days late.
- **Goodshuffle balances** (the "Amount Due" column of the project export), due on the event date or
  `forecast.balanceDueDaysBeforeEvent` days before it (Settings → Finance: receivables). A contract that also has an
  unpaid Wave invoice is the same money and is counted once, on the Wave side.
- **Balance due before the event**: events from today through `forecast.dueSoonDays` (default 30) with a balance.

"Draft reminder" opens an editable payment reminder (`paymentReminderDraft` in `src/lib/finance.ts`: names the sender
and Luxel) to copy, or "Open in my email" (a mailto link, hidden for clients who unsubscribed from email).
**The app never sends it.** Amounts are as fresh as the last Wave sync and Goodshuffle import.

The overview (`/finance`) also shows a data-health strip (last Goodshuffle import, how far the uploaded Wave
transactions go, Wave sync, invoices still to match), the year against last year by event month (Goodshuffle has no
signing date, so this compares events held), and, when Wave is used for invoicing, signed contracts with no invoice.


## Tax & prepayments (Finance → Tax & prepayments)

Read-only checks over the synced invoices; fixes happen in Wave (by a person or the bookkeeper).

- The Wave sync reads each invoice's line items (amount, account, sales taxes) in a separate query, so a field Wave
  rejects never stops the invoice sync: the error shows on the page and in the sync state (`itemsError`), and the last
  good read stays. Stored on `wave_invoices.items` / `tax_total` (migration 0040).
- **Lines without GST/HST:** any line on a non-draft invoice with an amount and no sales tax.
- **Prepayments booked as Sales:** invoices for events after the end of the current year (2027+ in 2026) whose lines
  post to an INCOME account; a customer prepayment belongs in a LIABILITY account (e.g. Customer Prepayments and
  Customer Credits) until the event. Event date: the order list row whose "Invoice Number" equals the invoice's Goodshuffle
  project number (newer rows) or its Wave invoice number (older rows; digits compared),
  else the linked Goodshuffle contract; invoices with neither are counted, not judged.
- `src/lib/wave-checks.ts` (pure, tested), `src/server/wave-checks.ts`; counts also in the order list sync reply.

**Wave transactions (the uploaded account-transactions CSV)** are where deposits and sales actually sit: Luxel's Wave
invoices stop at 2022 (43, all paid), so the invoice checks above cover only those. On the same page, from finished
uploads only:
- **Sales with no GST/HST:** a transaction with an income line and no line on a GST/HST/PST/QST/sales-tax account.
- **Deposits for future events booked as Sales:** an income transaction whose amount (with or without its tax) equals a
  future booking's deposit on the order list, inside `RECONCILE.depositWindow` around the booked date; a client name in
  the description breaks ties, two equal candidates with no name are left alone, each booking is used once.
