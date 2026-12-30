import { withPage } from "@/server/page";
import { waveChecks } from "@/server/wave-checks";
import { getWaveState } from "@/server/integrations/wave";
import { dateInTz } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";

const money = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 2 }));
const day = (d: string | null) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

/** Read-only Wave checks: lines without GST/HST, and prepayments for future events booked as Sales. Fixes happen in Wave. */
export default async function WaveChecksPage() {
  const { c, state } = await withPage(async (tx, p) => ({ c: await waveChecks(tx, dateInTz(p.now)), state: await getWaveState(p.session.orgId) }), "finance:view");
  const year = new Date().getFullYear();
  return (
    <div className="max-w-5xl">
      <PageHeader title="Tax & prepayments" description={<>Wave transactions and invoices, read only · {c.invoices} invoices synced{state.lastRunAt ? ` · last sync ${new Date(state.lastRunAt).toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}</>} />
      {state.itemsError && <p role="alert" className="mb-5 rounded-[var(--radius-card)] bg-warn-soft px-3 py-2 text-[13px] text-warn">Wave didn&apos;t return invoice lines: {state.itemsError}. Invoices still sync; these checks wait until lines can be read.</p>}

      <section aria-labelledby="h-ledger" className="mb-10">
        <h2 id="h-ledger" className="text-[length:var(--text-section)] font-semibold">Wave transactions</h2>
        {c.ledger.lines === 0 ? (
          <p className="mt-1 text-[13px] text-muted">No transactions uploaded yet. In Wave: Reports → Account Transactions → All accounts → Export CSV, then <a href="/finance/accounts/import" className="link-action">upload it here</a>. Deposits and sales live in transactions, not invoices.</p>
        ) : (
          <>
            <p className="mb-3 text-[13px] text-muted tabular">{c.ledger.lines} lines{c.ledger.covers ? ` · ${day(c.ledger.covers[0])} to ${day(c.ledger.covers[1])}` : ""}</p>
            <h3 className="text-[13px] font-semibold">Sales with no GST/HST · <span className="tabular">{c.ledger.tax.flagged.length} of {c.ledger.tax.checked}</span></h3>
            {c.ledger.tax.flagged.length === 0 ? <p className="mb-4 border-t border-rule py-2 text-[13px] text-muted">Every sales transaction has a tax line.</p> : (
              <ul className="mb-4 max-h-80 divide-y divide-rule overflow-auto border-y border-rule text-[13px]">
                {c.ledger.tax.flagged.map((t, k) => (
                  <li key={k} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate"><span className="tabular text-muted">{day(t.day)}</span> · {t.description || "(no description)"} <span className="text-xs text-muted">· {t.incomeAccounts.join(", ")}</span></span><span className="shrink-0 tabular">{money(t.incomeCredit)}</span></li>
                ))}
              </ul>
            )}
            <h3 className="text-[13px] font-semibold">Deposits for {year + 1}+ events booked as Sales · <span className="tabular">{c.ledger.prepay.flagged.length}</span> <span className="font-normal text-muted">({c.ledger.prepay.futureBookings} future bookings with a deposit on the order list)</span></h3>
            {c.ledger.prepay.flagged.length === 0 ? <p className="border-t border-rule py-2 text-[13px] text-muted">No deposit for a future event found in an income account.</p> : (
              <>
                <ul className="divide-y divide-rule border-y border-rule text-[13px]">
                  {c.ledger.prepay.flagged.map((f, k) => (
                    <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
                      <span className="min-w-0 flex-1"><span className="tabular text-muted">{day(f.day)}</span> · {f.description || "(no description)"} <span className="text-xs text-muted">· {f.accounts.join(", ")} · for {f.booking.client ?? "—"}, event {day(f.booking.eventDate)}{f.nameMatch ? "" : " (amount and date only)"}</span></span>
                      <span className="tabular">{money(f.amount)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted tabular">Total: {money(Math.round(c.ledger.prepay.flagged.reduce((t, f) => t + f.amount, 0) * 100) / 100)} in Sales that belongs in Customer Prepayments until the event. Check with your bookkeeper before re-categorizing in Wave.</p>
              </>
            )}
          </>
        )}
      </section>

      <h2 className="mb-3 text-[length:var(--text-section)] font-semibold">Wave invoices</h2>
      <section aria-labelledby="h-tax" className="mb-8">
        <h3 id="h-tax" className="text-[13px] font-semibold">Invoice lines without GST/HST</h3>
        <p className="mb-2 text-[13px] text-muted tabular">{c.tax.flagged.length} of {c.tax.checked} invoices{c.tax.notRead ? ` · ${c.tax.notRead} not read yet` : ""}</p>
        {c.tax.flagged.length === 0 ? <p className="border-t border-rule py-3 text-[13px] text-muted">{c.tax.checked ? "Every line has sales tax." : "No invoice lines read yet."}</p> : (
          <ul className="divide-y divide-rule border-y border-rule text-[13px]">
            {c.tax.flagged.map(({ invoice: i, lines }) => (
              <li key={i.id} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">Invoice {i.invoiceNumber ?? "(no number)"} <span className="font-normal text-muted">· {i.customerName ?? "—"} · {day(i.invoiceDate)}</span></span>
                  {i.viewUrl && <a href={i.viewUrl} target="_blank" rel="noreferrer" className="link-action text-xs">Open in Wave</a>}
                </div>
                <ul className="mt-1 space-y-0.5 text-xs text-muted">
                  {lines.map((l, k) => <li key={k} className="flex justify-between gap-3"><span className="truncate">{l.description || "(no description)"}</span><span className="tabular text-ink">{money(l.subtotal)} · no tax</span></li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="h-prepay">
        <h3 id="h-prepay" className="text-[13px] font-semibold">Invoices for {year + 1}+ events booked as Sales</h3>
        <p className="mb-2 text-[13px] text-muted tabular">{c.prepay.flagged.length} of {c.prepay.future} invoices for events after {year} · {c.prepay.correct} already in a liability account{c.prepay.noEventDate ? ` · ${c.prepay.noEventDate} with no event date found` : ""}{c.prepay.notRead ? ` · ${c.prepay.notRead} not read yet` : ""}</p>
        {c.prepay.flagged.length === 0 ? <p className="border-t border-rule py-3 text-[13px] text-muted">{c.prepay.future ? "None: future events sit in a liability account." : "No invoices for future events found."}</p> : (
          <>
            <ul className="divide-y divide-rule border-y border-rule text-[13px]">
              {c.prepay.flagged.map((f) => (
                <li key={f.invoice.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">Invoice {f.invoice.invoiceNumber ?? "(no number)"}</span>
                    <span className="ml-2 text-xs text-muted">{f.invoice.customerName ?? "—"} · event {day(f.eventDate)} ({f.source}) · {f.accounts.join(", ")}</span>
                  </span>
                  <span className="text-xs tabular"><span className="font-semibold">{money(f.salesAmount)}</span> in Sales{f.paid != null ? ` · ${money(f.paid)} paid` : ""}</span>
                  {f.invoice.viewUrl && <a href={f.invoice.viewUrl} target="_blank" rel="noreferrer" className="link-action text-xs">Open in Wave</a>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted tabular">Total in Sales for future events: {money(Math.round(c.prepay.flagged.reduce((t, f) => t + f.salesAmount, 0) * 100) / 100)}. Check with your bookkeeper before re-posting.</p>
          </>
        )}
      </section>
    </div>
  );
}
