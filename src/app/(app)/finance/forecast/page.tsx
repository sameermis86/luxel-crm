import Link from "next/link";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { forecast } from "@/server/forecast";
import { dateInTz } from "@/lib/dates";
import { C } from "@/lib/chart-colors";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Forecast" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const cad = (n: number | null) => {
  if (n == null) return "—";
  const r = Math.round(n);
  return (r < 0 ? "−" : "") + Math.abs(r).toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
};
const label = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;

/** Next 12 months: signed contracts + weighted open quotes, the cost run-rate from Wave, and rough cash. */
export default async function ForecastPage() {
  const f = await withPage((tx, p) => forecast(tx, p.now, dateInTz(p.now), p.settings.forecast), "finance:view");
  const canSales = can(f.page.session, "sales:view");
  const tax = 1 + f.taxRate;
  const max = Math.max(1, ...f.months.map((m) => (m.signed + m.pipeline * f.win.rate) / tax));
  const tot = (k: "revenue" | "costs" | "profit") => f.months.reduce((s, m) => s + (m[k] ?? 0), 0);
  const last = f.months[f.months.length - 1];
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Forecast"
        description={`The next 12 months by event month. Revenue = signed contracts + open quotes × ${Math.round(f.win.rate * 100)}% (the chance a quote is won), before ${Math.round(f.taxRate * 100)}% sales tax. A planning guide, not a promise.`}
      />
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Expected revenue, 12 months" value={cad(tot("revenue"))} sub={`${f.months.reduce((s, m) => s + m.signedCount, 0)} signed events + ${f.months.reduce((s, m) => s + m.pipelineCount, 0)} open quotes`} />
        <Kpi label="Quote win rate used" value={`${Math.round(f.win.rate * 100)}%`} sub={f.win.fromHistory ? `from ${f.win.decided} decided quotes, last 12 months` : `default (only ${f.win.decided} decided quotes so far)`} />
        <Kpi label="Expected profit" value={f.costs ? cad(tot("profit")) : "—"} sub={f.costs ? `costs: ${Math.round(f.costs.cogsShare * 100)}% of income + ${cad(f.costs.monthly)}/month` : "Upload Wave transactions for costs"} />
        <Kpi label="Cash in 12 months (rough)" value={last.cash == null ? "—" : cad(last.cash)} sub={f.cashToday == null ? "Connect Wave for today's balance" : `from ${cad(f.cashToday)} in the bank today`} />
      </section>

      <section className="card py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[length:var(--text-section)]">Expected revenue by event month</h2>
          <div className="flex gap-4 text-xs text-muted" aria-hidden>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C.revenue }} />Signed</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C.quote_out }} />Open quotes (weighted)</span>
          </div>
        </div>
        <div className="mt-4 flex h-52 items-end gap-[2px] border-b border-edge" role="img" aria-label="Expected revenue by month; the table below has the numbers">
          {f.months.map((m) => {
            const s = m.signed / tax, q = (m.pipeline * f.win.rate) / tax;
            return (
              <div key={m.month} className="group relative flex h-full flex-1 flex-col justify-end" tabIndex={0} aria-label={`${label(m.month)}: signed ${cad(s)}, weighted quotes ${cad(q)}`}>
                {q > 0 && <div className="mx-auto w-[min(70%,36px)] rounded-t-[4px]" style={{ height: `${(q / max) * 100}%`, background: C.quote_out, marginBottom: s > 0 ? 2 : 0 }} />}
                {s > 0 && <div className={`mx-auto w-[min(70%,36px)] ${q > 0 ? "" : "rounded-t-[4px]"}`} style={{ height: `${Math.max(1, (s / max) * 100)}%`, background: C.revenue }} />}
                <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md border border-edge bg-card px-2 py-1 text-xs whitespace-nowrap shadow-lg group-hover:block group-focus:block">
                  <strong className="font-semibold">{label(m.month)}</strong> · signed {cad(s)} · quotes {cad(q)}
                </span>
              </div>
            );
          })}
        </div>
        <div className="mt-1.5 flex gap-[2px] text-center text-xs text-muted">{f.months.map((m) => <span key={m.month} className="flex-1">{MONTHS[Number(m.month.slice(5)) - 1]}</span>)}</div>
      </section>

      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-card-2">
              <tr><th className="th">Month</th><th className="th text-right">Signed (incl. tax)</th><th className="th text-right">Open quotes (full)</th><th className="th text-right">Expected revenue</th><th className="th text-right">Costs</th><th className="th text-right">Profit</th><th className="th text-right">Cash (rough)</th></tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {f.months.map((m) => (
                <tr key={m.month}>
                  <td className="td">{label(m.month)}</td>
                  <td className="td text-right tabular">{cad(m.signed)} <span className="text-xs text-muted">· {m.signedCount}</span></td>
                  <td className="td text-right tabular">{cad(m.pipeline)} <span className="text-xs text-muted">· {m.pipelineCount}</span></td>
                  <td className="td text-right tabular font-semibold">{cad(m.revenue)}</td>
                  <td className="td text-right tabular">{cad(m.costs)}</td>
                  <td className={`td text-right tabular ${m.profit != null && m.profit < 0 ? "font-semibold text-ink" : ""}`}>{cad(m.profit)}</td>
                  <td className="td text-right tabular">{cad(m.cash)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="space-y-1 border-t border-edge px-5 py-3 text-xs text-muted">
          <li>Signed = Goodshuffle contracts imported in <Link href="/finance" className="underline">Contracts &amp; revenue</Link>, plus Won leads not imported yet (their quote value).</li>
          {canSales ? <li>Open quotes = leads at Proposal sent (or Goodshuffle quote sent) with a quote or Quote Builder estimate.{f.unpriced ? ` ${f.unpriced} open quote(s) have no value yet and aren't counted.` : ""}</li> : <li>You don&apos;t have Sales access, so open quotes aren&apos;t included.</li>}
          <li>Costs = the last {f.costs?.months ?? "few"} months of <Link href="/finance/accounts" className="underline">Wave transactions</Link>: cost of goods as a share of income, plus average monthly expenses. Cash adds each month&apos;s profit to today&apos;s bank balance; deposits really arrive earlier than events.</li>
        </ul>
      </section>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card py-3">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-1 text-[length:var(--text-figure)] font-semibold leading-none tabular">{value}</p>
      <p className="mt-1.5 text-xs text-muted">{sub}</p>
    </div>
  );
}
