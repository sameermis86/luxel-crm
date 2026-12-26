import Link from "next/link";
import { withPage } from "@/server/page";
import { bankDepositsFromWave, ordersForRecon, orderBookData } from "@/server/order-book";
import { reconcile, RECONCILE } from "@/lib/reconcile";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reconcile" };

const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 2 });
const day = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Master order list (billed and recorded as received) against money that reached the bank (Wave). Read only. */
export default async function ReconcilePage() {
  const { orders, bank, last } = await withPage(async (tx) => {
    const [orders, bank, data] = await Promise.all([ordersForRecon(tx), bankDepositsFromWave(tx), orderBookData(tx)]);
    return { orders, bank, last: data.last };
  }, "finance:view");
  const r = reconcile(orders, bank.deposits, bank.coverage);
  const pct = r.inScope.amount ? Math.round((r.matched.amount / r.inScope.amount) * 100) : null;

  return (
    <div>
      <PageHeader
        title="Reconcile"
        description={
          <>
            Payments recorded in the master order list{last ? ` (${last.sourceFile})` : ""} against deposits in the bank from Wave
            {bank.coverage ? `, ${day(bank.coverage.from)} to ${day(bank.coverage.to)}` : ""}. Read only; fix differences in the order list or in Wave.
          </>
        }
      />

      {orders.length === 0 ? (
        <p className="border-t border-rule py-6 text-sm text-muted">No orders yet. They arrive with the daily OneDrive sync (see <Link href="/finance/bookings" className="underline">Bookings</Link>).</p>
      ) : (
        <>
          <dl className="mb-10 grid grid-cols-2 border-t border-rule sm:grid-cols-3 lg:grid-cols-5">
            <Fig label="Recorded as received" value={money(r.recorded.amount)} sub={`${r.recorded.count} deposits and final payments, all time`} />
            <Fig label="Found in the bank" value={bank.coverage ? money(r.matched.amount) : "–"} sub={bank.coverage ? `${r.matched.count} of ${r.inScope.count} in the bank period${pct != null ? ` (${pct}%)` : ""}` : "upload Wave transactions first"} />
            <Fig label="Recorded, not in bank" value={bank.coverage ? money(r.notFound.amount) : "–"} sub={bank.coverage ? `${r.notFound.count} payments to check` : ""} warn={r.notFound.count > 0} />
            <Fig label="Bank money, no order" value={bank.coverage ? money(r.unexplained.amount) : "–"} sub={bank.coverage ? `${r.unexplained.count} deposits` : ""} />
            <Fig label="Orders that don't add up" value={String(r.mathIssues.length)} sub="deposit + final + balance ≠ total" warn={r.mathIssues.length > 0} />
          </dl>

          {!bank.coverage && (
            <p className="mb-10 border-l-2 border-ink bg-surface-2 px-4 py-3 text-sm">
              No bank data yet. Upload Wave transactions (CSV) on <Link href="/finance/accounts" className="font-semibold underline">Profit &amp; cash</Link>; matching starts right away. {r.cash.count ? `${r.cash.count} cash payments (${money(r.cash.amount)}) are never expected in the bank.` : ""}
            </p>
          )}

          {r.mathIssues.length > 0 && (
            <section aria-labelledby="h-math" className="mb-10">
              <h2 id="h-math" className="mb-1 text-[length:var(--text-section)]">Orders whose numbers don&apos;t add up</h2>
              <p className="mb-2 text-[13px] text-muted">In the master list, deposit + final payment + balance should equal the total. Fix the row in OneDrive; the next sync picks it up.</p>
              <Table head={["Event", "Client", "Total", "Deposit", "Final", "Balance", "Off by"]} right={[2, 3, 4, 5, 6]}>
                {r.mathIssues.map(({ order: o, diff }) => (
                  <tr key={o.id} className="border-b border-rule">
                    <td className="td pl-0 whitespace-nowrap tabular">{day(o.eventDate)}</td><td className="td">{o.client ?? "No name"}</td>
                    <td className="td text-right tabular">{money(o.total)}</td><td className="td text-right tabular">{money(o.deposit ?? 0)}</td><td className="td text-right tabular">{money(o.finalPayment ?? 0)}</td><td className="td text-right tabular">{money(o.balance ?? 0)}</td>
                    <td className="td pr-0 text-right font-semibold tabular">{diff > 0 ? "+" : ""}{money(diff)}</td>
                  </tr>
                ))}
              </Table>
            </section>
          )}

          {bank.coverage && (
            <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
              <section aria-labelledby="h-notfound">
                <h2 id="h-notfound" className="mb-1 text-[length:var(--text-section)]">Recorded, not found in the bank</h2>
                <p className="mb-2 text-[13px] text-muted">No deposit of the same amount (±${RECONCILE.amountTolerance}) in the expected weeks. Could be split, paid by card, or not received.</p>
                {r.notFound.items.length === 0 ? <p className="border-t border-rule py-3 text-[13px] text-muted">Every payment in the bank period was found.</p> : (
                  <Table head={["Event", "Client", "Payment", "Amount"]} right={[3]}>
                    {r.notFound.items.map((p) => (
                      <tr key={`${p.orderId}-${p.kind}`} className="border-b border-rule"><td className="td pl-0 whitespace-nowrap tabular">{day(p.eventDate)}</td><td className="td">{p.client ?? "No name"}</td><td className="td">{p.kind === "deposit" ? "Deposit" : "Final payment"}</td><td className="td pr-0 text-right font-semibold tabular">{money(p.amount)}</td></tr>
                    ))}
                  </Table>
                )}
              </section>
              <section aria-labelledby="h-unexplained">
                <h2 id="h-unexplained" className="mb-1 text-[length:var(--text-section)]">Bank deposits with no order</h2>
                <p className="mb-2 text-[13px] text-muted">Money in with no matching payment in the order list: a missing row, a rental, a refund reversal, or another income.</p>
                {r.unexplained.items.length === 0 ? <p className="border-t border-rule py-3 text-[13px] text-muted">None.</p> : (
                  <Table head={["Date", "Description", "Amount"]} right={[2]}>
                    {r.unexplained.items.map((d) => (
                      <tr key={d.id} className="border-b border-rule"><td className="td pl-0 whitespace-nowrap tabular">{day(d.day)}</td><td className="td max-w-[260px] truncate" title={d.description ?? ""}>{d.description ?? "–"}</td><td className="td pr-0 text-right font-semibold tabular">{money(d.amount)}</td></tr>
                    ))}
                  </Table>
                )}
              </section>
              <details className="lg:col-span-2">
                <summary className="cursor-pointer text-[13px] font-semibold hover:text-accent">Matched payments ({r.matches.length})</summary>
                <Table head={["Event", "Client", "Payment", "Bank date", "Bank description", "Amount"]} right={[5]}>
                  {r.matches.map((m) => (
                    <tr key={`${m.payment.orderId}-${m.payment.kind}`} className="border-b border-rule"><td className="td pl-0 whitespace-nowrap tabular">{day(m.payment.eventDate)}</td><td className="td">{m.payment.client ?? "No name"}</td><td className="td">{m.payment.kind === "deposit" ? "Deposit" : "Final"}{m.byName ? "" : <span className="text-muted"> (by amount)</span>}</td><td className="td whitespace-nowrap tabular">{day(m.deposit.day)}</td><td className="td max-w-[240px] truncate text-muted" title={m.deposit.description ?? ""}>{m.deposit.description ?? "–"}</td><td className="td pr-0 text-right tabular">{money(m.payment.amount)}</td></tr>
                  ))}
                </Table>
              </details>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Fig({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="border-b border-rule py-3 pr-4">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className={`mt-0.5 text-[22px] leading-tight font-semibold tabular ${warn ? "text-ink" : ""}`}>{value}</dd>
      <dd className="text-xs text-muted">{sub}</dd>
    </div>
  );
}

function Table({ head, right, children }: { head: string[]; right: number[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-t border-rule text-[13px]">
        <thead><tr className="border-b border-rule">{head.map((h, i) => <th key={h} className={`th ${i === 0 ? "pl-0" : ""} ${i === head.length - 1 ? "pr-0" : ""} ${right.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
