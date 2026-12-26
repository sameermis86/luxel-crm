import Link from "next/link";
import { Upload } from "lucide-react";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { ledgerReport, ledgerYears, type PnlRow } from "@/server/ledger";
import { waveBalances } from "@/server/finance";
import { waveConfigured } from "@/server/integrations/wave";
import { dateInTz } from "@/lib/dates";
import { C } from "@/lib/chart-colors";
import { PageHeader } from "@/components/page-header";
import { Balances } from "../balances";

export const dynamic = "force-dynamic";
export const metadata = { title: "Profit & cash" };

const cad = (n: number) => {
  const r = Math.round(n);
  return (r < 0 ? "−" : "") + Math.abs(r).toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

/** P&L, cash flow and balance sheet from Wave: transactions uploaded as CSV, balances live from the API. */
export default async function ProfitCashPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const sp = await searchParams;
  const data = await withPage(async (tx, p) => {
    const today = dateInTz(p.now);
    const years = await ledgerYears(tx);
    const thisYear = Number(today.slice(0, 4));
    const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : years.includes(thisYear) ? thisYear : years[years.length - 1] ?? thisYear;
    const report = years.length ? await ledgerReport(tx, year) : null;
    const balances = waveConfigured() ? await waveBalances(tx, today) : null;
    return { years, year, report, balances, today };
  }, "finance:view");
  const { years, year, report, balances, page } = data;
  const canUpload = can(page.session, "finance:manage");

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Profit & cash"
        description="Profit and loss and cash flow from transactions exported from Wave; balances live from Wave. Amounts are Wave's, before any adjustments your accountant makes."
        actions={
          <>
            {years.length > 0 && (
              <nav className="seg" aria-label="Year">
                {years.map((y) => <Link key={y} href={`/finance/accounts?year=${y}`} aria-current={y === year ? "page" : undefined} className="seg-item">{y}</Link>)}
              </nav>
            )}
            {canUpload && <Link href="/finance/accounts/import" className="btn"><Upload size={15} strokeWidth={1.75} /> Upload from Wave</Link>}
          </>
        }
      />

      {!report ? (
        <div className="card px-5 py-10 text-center">
          <h2 className="text-[length:var(--text-section)]">No transactions uploaded yet</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
            Export <span className="text-ink">Account Transactions (General Ledger)</span> from Wave&apos;s Reports as CSV and upload it here. Profit and loss and cash flow by month appear straight away.
          </p>
          {canUpload && <Link href="/finance/accounts/import" className="btn-primary mt-4">Upload from Wave</Link>}
        </div>
      ) : (
        <Report r={report} year={year} />
      )}

      {balances && balances.groups.length > 0 && <Balances b={balances} title="Balance sheet, live from Wave" />}
    </div>
  );
}

function Report({ r, year }: { r: NonNullable<Awaited<ReturnType<typeof ledgerReport>>>; year: number }) {
  const t = r.totals;
  const shown = Array.from({ length: 12 }, (_, i) => r.covered.has(i + 1));
  const max = Math.max(1, ...t.net.map((v, i) => (shown[i] ? Math.abs(v) : 0)));
  const last = r.imports[0];
  const cashShown = r.cash.filter((_, i) => shown[i]);
  return (
    <>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label={`${year} profit and loss`}>
        <Kpi label={`Income, ${year}`} value={cad(t.year.income)} sub={r.span?.first ? `${r.span.first} to ${r.span.last}` : "—"} />
        <Kpi label="Gross profit" value={cad(t.year.gross)} sub={`${pct(t.year.gross, t.year.income)} of income, after ${cad(t.year.cogs)} cost of goods`} />
        <Kpi label="Expenses" value={cad(t.year.expenses)} sub="operating, payroll and fees" />
        <Kpi label="Net profit" value={cad(t.year.net)} sub={`${pct(t.year.net, t.year.income)} of income`} />
      </section>

      <section className="card py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[length:var(--text-section)]">Net profit by month, {year}</h2>
          <div className="flex gap-4 text-xs text-muted" aria-hidden>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C.won }} />Profit</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C.lost }} />Loss</span>
          </div>
        </div>
        <div className="mt-4 flex h-48 gap-[2px]" role="img" aria-label={`Net profit by month in ${year}; the table below has the numbers`}>
          {t.net.map((v, i) => (
            <div key={i} className="group relative flex h-full flex-1 flex-col" tabIndex={shown[i] ? 0 : -1} aria-label={`${MONTHS[i]} ${year}: ${shown[i] ? cad(v) : "no data"}`}>
              <div className="flex h-1/2 flex-col justify-end border-b border-edge">
                {shown[i] && v > 0 && <div className="mx-auto w-[min(70%,36px)] rounded-t-[4px]" style={{ height: `${Math.max(2, (v / max) * 100)}%`, background: C.won }} />}
              </div>
              <div className="flex h-1/2 flex-col justify-start">
                {shown[i] && v < 0 && <div className="mx-auto w-[min(70%,36px)] rounded-b-[4px]" style={{ height: `${Math.max(2, (-v / max) * 100)}%`, background: C.lost }} />}
              </div>
              {shown[i] && (
                <span className="pointer-events-none absolute top-0 left-1/2 z-10 hidden -translate-x-1/2 rounded-md border border-edge bg-card px-2 py-1 text-xs whitespace-nowrap shadow-lg group-hover:block group-focus:block">
                  <strong className="font-semibold">{MONTHS[i]}</strong> · income {cad(t.income[i])} · net {cad(v)}
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-[2px] text-center text-xs text-muted">{MONTHS.map((m, i) => <span key={m} className={`flex-1 ${shown[i] ? "" : "text-faint"}`}>{m}</span>)}</div>
      </section>

      <section className="card overflow-hidden">
        <div className="px-5 pt-5">
          <h2 className="text-[length:var(--text-section)]">Profit &amp; loss, {year}</h2>
          <p className="mt-1 text-xs text-muted">By the date in Wave. Months with nothing uploaded are blank. Compare the totals with Wave&apos;s own Profit &amp; Loss report.</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="bg-card-2">
              <tr>
                <th className="th sticky left-0 z-10 bg-card-2">Account</th>
                {MONTHS.map((m) => <th key={m} className="th text-right">{m}</th>)}
                <th className="th text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              <Group title="Income" rows={r.income} shown={shown} />
              <Total label="Total income" v={t.income} total={t.year.income} shown={shown} />
              {r.cogs.length > 0 && <Group title="Cost of goods sold" rows={r.cogs} shown={shown} />}
              <Total label="Gross profit" v={t.gross} total={t.year.gross} shown={shown} strong />
              <Group title="Expenses" rows={r.expenses} shown={shown} />
              <Total label="Total expenses" v={t.expenses} total={t.year.expenses} shown={shown} />
              <Total label="Net profit" v={t.net} total={t.year.net} shown={shown} strong />
            </tbody>
          </table>
        </div>
        {r.unmatched.lines > 0 && (
          <p className="border-t border-edge px-5 py-3 text-xs font-semibold text-ink">
            {r.unmatched.lines} line{r.unmatched.lines === 1 ? "" : "s"} on accounts that aren&apos;t in Wave&apos;s chart of accounts are left out: {r.unmatched.accounts.join(", ")}.
          </p>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="px-5 pt-5">
          <h2 className="text-[length:var(--text-section)]">Cash flow, {year}</h2>
          <p className="mt-1 text-xs text-muted">Money in and out of the bank accounts. Moves between your own bank accounts are left out. Credit card spending shows when the card is paid.</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-card-2"><tr><th className="th">Month</th><th className="th text-right">Money in</th><th className="th text-right">Money out</th><th className="th text-right">Net</th><th className="th text-right">Bank at month end</th></tr></thead>
            <tbody className="divide-y divide-edge">
              {cashShown.map((c) => (
                <tr key={c.month}>
                  <td className="td">{MONTHS[Number(c.month.slice(5)) - 1]}</td>
                  <td className="td text-right tabular">{cad(c.in)}</td>
                  <td className="td text-right tabular">{cad(c.out)}</td>
                  <td className="td text-right tabular font-semibold">{cad(c.net)}</td>
                  <td className="td text-right tabular">{c.closing == null ? <span className="text-faint">—</span> : cad(c.closing)}</td>
                </tr>
              ))}
              <tr className="bg-card-2 font-semibold">
                <td className="td">Total</td>
                <td className="td text-right tabular">{cad(cashShown.reduce((s, c) => s + c.in, 0))}</td>
                <td className="td text-right tabular">{cad(cashShown.reduce((s, c) => s + c.out, 0))}</td>
                <td className="td text-right tabular">{cad(cashShown.reduce((s, c) => s + c.net, 0))}</td>
                <td className="td" />
              </tr>
            </tbody>
          </table>
        </div>
        {cashShown.every((c) => c.closing == null) && (
          <p className="border-t border-edge px-5 py-3 text-xs text-muted">Month-end bank balances appear when the upload is Wave&apos;s Account Transactions report (it has starting balances), or when it runs to a day we have a balance snapshot for (since the first Wave sync).</p>
        )}
      </section>

      {last && (
        <p className="text-xs text-muted">
          Last upload {last.finishedAt?.toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })}{last.filename ? ` (${last.filename})` : ""}: {last.dateFrom} to {last.dateTo}, {last.lines.toLocaleString()} lines.
        </p>
      )}
    </>
  );
}

function Group({ title, rows, shown }: { title: string; rows: PnlRow[]; shown: boolean[] }) {
  return (
    <>
      <tr><td colSpan={14} className="sticky left-0 bg-card px-4 pt-4 pb-1 text-[13px] font-semibold text-muted">{title}</td></tr>
      {rows.map((r) => (
        <tr key={`${r.type}|${r.subtype}|${r.account}`} className="border-t border-edge">
          <td className="td sticky left-0 z-10 max-w-[220px] truncate bg-card" title={r.account}>{r.account}</td>
          {r.months.map((v, i) => <td key={i} className="td text-right tabular text-[13px]">{shown[i] ? (Math.abs(v) < 0.5 ? <span className="text-faint">–</span> : cad(v)) : ""}</td>)}
          <td className="td text-right tabular">{cad(r.total)}</td>
        </tr>
      ))}
      {rows.length === 0 && <tr className="border-t border-edge"><td colSpan={14} className="td text-muted">None</td></tr>}
    </>
  );
}

function Total({ label, v, total, shown, strong }: { label: string; v: number[]; total: number; shown: boolean[]; strong?: boolean }) {
  return (
    <tr className={`border-t border-edge-strong ${strong ? "bg-card-2 font-semibold" : ""}`}>
      <td className={`td sticky left-0 z-10 ${strong ? "bg-card-2" : "bg-card"}`}>{label}</td>
      {v.map((x, i) => <td key={i} className="td text-right tabular text-[13px]">{shown[i] ? cad(x) : ""}</td>)}
      <td className="td text-right tabular">{cad(total)}</td>
    </tr>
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
