import Link from "next/link";
import { Upload } from "lucide-react";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { financeHealth, financeOverview, financeYearOverYear, financeYears, signedNotInvoiced, waveBalances } from "@/server/finance";
import { getWaveState, waveConfigured } from "@/server/integrations/wave";
import { waveAccounts } from "@/db/schema";
import { sql } from "drizzle-orm";
import { addDaysToDate, dateInTz } from "@/lib/dates";
import { daysBetween } from "@/lib/finance";
import { titleCase } from "@/lib/format";
import { C } from "@/lib/chart-colors";
import { PageHeader } from "@/components/page-header";
import { Balances } from "./balances";

export const dynamic = "force-dynamic";
export const metadata = { title: "Finance" };

const cad = (n: number, whole = true) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: whole ? 0 : 2 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Finance overview: contracts imported from Goodshuffle, by event date. Accounting stays in Wave. */
export default async function FinancePage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const sp = await searchParams;
  const data = await withPage(async (tx, p) => {
    const today = dateInTz(p.now);
    const thisYear = Number(today.slice(0, 4));
    const years = await financeYears(tx);
    // default: this year if it has contracts, else the next year that does, else the latest
    const fallback = years.includes(thisYear) ? thisYear : years.find((y) => y > thisYear) ?? years[years.length - 1] ?? thisYear;
    const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : fallback;
    const o = await financeOverview(tx, `${year}-01-01`, `${year + 1}-01-01`, today);
    const [cash] = await tx
      .select({ total: sql<number>`coalesce(sum(${waveAccounts.balance}), 0)::float`, n: sql<number>`count(*)::int` })
      .from(waveAccounts)
      .where(sql`${waveAccounts.subtype} = 'CASH_AND_BANK' and not ${waveAccounts.archived}`);
    const balances = waveConfigured() ? await waveBalances(tx, today) : null;
    const health = await financeHealth(tx);
    const yoy = await financeYearOverYear(tx, year, today);
    const notInvoiced = health.waveInvoices > 0 ? await signedNotInvoiced(tx, today) : [];
    return { ...o, year, years, today, cash, balances, health, yoy, notInvoiced, waveState: waveConfigured() ? await getWaveState(p.session.orgId) : null };
  }, "finance:view");
  const { kpis, ahead, byMonth, bySource, list, undated, lastImport, year, years, page, wave, waveState, cash, balances, health, yoy, notInvoiced, today } = data;
  // invoice figures only when Wave is actually used for invoicing (Luxel's Wave holds bank transactions)
  const waveOn = !!waveState?.lastRunAt && !waveState.lastError && (wave.year.count > 0 || wave.invoicedBy.size > 0);
  const canImport = can(page.session, "finance:manage");
  const months = Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { key, label: MONTHS[i], ...(byMonth.find((m) => m.month === key) ?? { contracts: 0, total: 0 }) };
  });
  const max = Math.max(1, ...months.map((m) => m.total));
  const avg = kpis.contracts ? kpis.total / kpis.contracts : 0;
  const best = months.reduce<(typeof months)[number] | null>((b, m) => (m.total > (b?.total ?? 0) ? m : b), null);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Contracts & revenue"
        description="Revenue from signed Goodshuffle contracts, by event date. Amounts are contract totals as Goodshuffle reports them (including tax). Accounting lives in Wave."
        actions={
          <>
            <nav className="seg" aria-label="Year">
              {(years.length ? years : [year]).map((y) => (
                <Link key={y} href={`/finance?year=${y}`} aria-current={y === year ? "page" : undefined} className="seg-item">{y}</Link>
              ))}
            </nav>
            {canImport && <Link href="/finance/import" className="btn"><Upload size={15} strokeWidth={1.75} /> Import from Goodshuffle</Link>}
          </>
        }
      />

      <Health h={health} today={today} waveState={waveState} canImport={canImport} />

      {!lastImport ? (
        <div className="card px-5 py-10 text-center">
          <h2 className="text-[length:var(--text-section)]">No contracts yet</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted">Export the project list from Goodshuffle as CSV and import it here: only signed contracts are kept. Re-import any time to update.</p>
          {canImport && <Link href="/finance/import" className="btn-primary mt-4">Import from Goodshuffle</Link>}
        </div>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label={`${year} figures`}>
            <Kpi label={`Revenue, ${year} events`} value={cad(kpis.total)} sub={`${kpis.contracts} signed contract${kpis.contracts === 1 ? "" : "s"}`} />
            <Kpi label="Average booking" value={cad(avg)} sub={`${year} events`} />
            {waveOn ? (
              <Kpi label={`Invoiced in Wave, ${year}`} value={cad(wave.year.total)} sub={`${wave.year.count} invoice${wave.year.count === 1 ? "" : "s"} dated ${year}`} />
            ) : (
              <Kpi label="Biggest month" value={best ? cad(best.total) : "—"} sub={best ? `${best.label} ${year}, ${best.contracts} contract${best.contracts === 1 ? "" : "s"}` : "—"} />
            )}
            <Kpi label="All upcoming events" value={cad(ahead.total)} sub={`${ahead.contracts} contract${ahead.contracts === 1 ? "" : "s"} from today on, every year`} />
          </section>

          <section className="card py-3">
            <h2 className="text-[length:var(--text-section)]">Revenue by event month, {year}</h2>
            <div className="mt-4 flex h-48 items-end gap-[2px] border-b border-edge" role="img" aria-label={`Revenue by month in ${year}; the table view has the numbers`}>
              {months.map((m) => (
                <div key={m.key} className="group relative flex h-full flex-1 flex-col justify-end" tabIndex={0} aria-label={`${m.label} ${year}: ${cad(m.total)}, ${m.contracts} contracts`}>
                  {m.total > 0 && <div className="mx-auto w-[min(70%,36px)] rounded-t-[4px]" style={{ height: `${Math.max(2, (m.total / max) * 100)}%`, background: C.revenue }} />}
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md border border-edge bg-card px-2 py-1 text-xs whitespace-nowrap shadow-lg group-hover:block group-focus:block">
                    <strong className="font-semibold">{m.label} {year}</strong> · {cad(m.total)} · {m.contracts} contract{m.contracts === 1 ? "" : "s"}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex gap-[2px] text-center text-xs text-muted">{months.map((m) => <span key={m.key} className="flex-1">{m.label}</span>)}</div>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted hover:text-ink">Table view</summary>
              <table className="mt-2 w-full max-w-lg">
                <thead><tr><th className="th pl-0">Month</th><th className="th text-right">Contracts</th><th className="th text-right">Revenue</th></tr></thead>
                <tbody className="divide-y divide-edge">{months.map((m) => <tr key={m.key}><td className="td pl-0">{m.label}</td><td className="td text-right tabular">{m.contracts}</td><td className="td text-right tabular">{cad(m.total)}</td></tr>)}</tbody>
              </table>
            </details>
          </section>

          <YearOverYear y={yoy} />

          {notInvoiced.length > 0 && <NotInvoiced rows={notInvoiced} today={today} />}

          {balances && balances.groups.length > 0 && <Balances b={balances} />}

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className="card overflow-hidden">
              <h2 className="px-5 pt-5 text-[length:var(--text-section)]">Contracts, {year}</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px]">
                  <thead className="bg-card-2"><tr><th className="th">Event</th><th className="th">Project</th><th className="th">Client</th><th className="th text-right">Revenue</th>{waveOn && <th className="th text-right">Invoiced in Wave</th>}</tr></thead>
                  <tbody className="divide-y divide-edge">
                    {list.length === 0 && <tr><td colSpan={waveOn ? 5 : 4} className="td py-10 text-center text-muted">No contracts with {year} events.</td></tr>}
                    {list.map(({ c, recordId }) => {
                      return (
                        <tr key={c.id}>
                          <td className="td whitespace-nowrap tabular">{c.eventDate}</td>
                          <td className="td"><span className="font-mono text-xs text-muted">{c.project}</span>{c.leadId && <Link href={`/leads/${c.leadId}`} className="ml-2 text-xs text-muted hover:text-ink">{recordId}</Link>}</td>
                          <td className="td">{c.client ?? c.name ?? "—"}</td>
                          <td className="td text-right tabular">{cad(c.total ?? 0, false)}</td>
                          {waveOn && (() => {
                            const w = wave.invoicedBy.get(c.id);
                            return (
                              <td className="td text-right tabular">
                                {w ? <>{cad(w.total, false)}{w.count > 1 && <span className="block text-xs text-muted">{w.count} invoices</span>}</> : <span className="chip border-rule bg-surface-2 font-semibold text-ink">Not invoiced</span>}
                              </td>
                            );
                          })()}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
            <aside className="space-y-4">
              <section className="card py-3">
                <h2 className="text-[length:var(--text-section)]">Revenue by lead source</h2>
                <ul className="mt-2 divide-y divide-edge text-sm">
                  {bySource.map((s) => (
                    <li key={s.source} className="flex justify-between gap-2 py-1.5"><span>{s.source === "unlinked" ? <span className="text-muted">Not matched to a lead</span> : titleCase(s.source)}</span><span className="tabular">{cad(s.total)} <span className="text-xs text-muted">· {s.contracts}</span></span></li>
                  ))}
                  {bySource.length === 0 && <li className="py-2 text-muted">—</li>}
                </ul>
              </section>
              <section className="card py-3 text-sm">
                <h2 className="text-[length:var(--text-section)]">Accounting: Wave</h2>
                {!waveState ? (
                  <>
                    <p className="mt-1 text-muted">Not connected. Add <code className="font-mono text-xs">WAVE_ACCESS_TOKEN</code> in Vercel (a Full Access Token from Wave&apos;s developer portal) to bring in invoices, read-only.</p>
                    <span className="chip mt-2 border-edge bg-card-2 text-muted">Not linked yet</span>
                  </>
                ) : waveState.lastError ? (
                  <p className="mt-1 font-semibold text-ink">Last sync failed: {waveState.lastError}</p>
                ) : !waveState.lastRunAt ? (
                  <p className="mt-1 text-muted">Connected; the first sync runs within 15 minutes.</p>
                ) : (
                  <>
                    <p className="mt-1 text-muted">
                      {waveState.businessName}: {waveState.accounts ?? 0} accounts synced, read-only.
                      {cash.n > 0 && <> Cash &amp; bank today: <span className="font-semibold text-ink tabular">{cad(cash.total)}</span>.</>}
                      {(waveState.invoices ?? 0) > 0 && ` ${waveState.invoices} invoices, ${waveState.matched} matched to a contract.`}
                    </p>
                    <p className="hint">Synced {new Date(waveState.lastRunAt).toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })}</p>
                  </>
                )}
              </section>
              {waveOn && wave.unmatched.length > 0 && (
                <section className="card py-3 text-sm">
                  <h2 className="text-[length:var(--text-section)]">Wave invoices without a contract, {year}</h2>
                  <p className="mt-1 text-xs text-muted">No Goodshuffle project number we know on these. Add it to the invoice&apos;s PO/SO number in Wave to match it.</p>
                  <ul className="mt-2 divide-y divide-edge">
                    {wave.unmatched.map((u) => (
                      <li key={u.id} className="flex justify-between gap-2 py-1.5">
                        <span className="min-w-0 truncate">{u.viewUrl ? <a href={u.viewUrl} target="_blank" rel="noreferrer" className="hover:underline">#{u.invoiceNumber}</a> : `#${u.invoiceNumber}`} <span className="text-muted">{u.customerName ?? ""}{u.project ? ` · ${u.project}` : ""}</span></span>
                        <span className="tabular">{cad(u.total ?? 0)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <p className="text-xs text-muted">
                Last import {lastImport.createdAt.toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })}{lastImport.filename ? ` (${lastImport.filename})` : ""}: {lastImport.created} new, {lastImport.updated} updated.
                {undated > 0 ? ` ${undated} contract(s) have no event date and aren't in any year.` : ""}
              </p>
            </aside>
          </div>
        </>
      )}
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

const ago = (d: Date | null, now: string) => (d ? Math.max(0, daysBetween(dateInTz(d), now)) : null); // Toronto dates on both sides
const when = (d: Date | null) => (d ? d.toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric" }) : "never");

/** How fresh each source is: Goodshuffle import, Wave transactions upload, Wave sync, unmatched invoices. */
function Health({ h, today, waveState, canImport }: { h: Awaited<ReturnType<typeof financeHealth>>; today: string; waveState: { lastRunAt?: string | Date | null; lastError?: string | null } | null; canImport: boolean }) {
  const imp = ago(h.lastImportAt, today);
  const led = ago(h.ledgerUploadedAt, today);
  const throughAgo = h.ledgerThrough ? daysBetween(h.ledgerThrough, today) : null;
  const sync = waveState?.lastRunAt ? new Date(waveState.lastRunAt) : null;
  const items: { label: string; value: string; tone: "ok" | "warn" | "off"; hint: React.ReactNode }[] = [
    {
      label: "Goodshuffle contracts",
      value: h.lastImportAt ? `Imported ${when(h.lastImportAt)}` : "Not imported",
      tone: imp == null ? "off" : imp > 14 ? "warn" : "ok",
      hint: imp == null ? (canImport ? <Link href="/finance/import" className="underline">Import the project list</Link> : "Ask an owner to import") : imp > 14 ? <>{imp} days ago: {canImport ? <Link href="/finance/import" className="underline">re-import</Link> : "re-import"} for current balances</> : `${imp === 0 ? "today" : `${imp} day${imp === 1 ? "" : "s"} ago`}`,
    },
    {
      label: "Wave transactions (P&L)",
      value: h.ledgerThrough ? `Through ${new Date(h.ledgerThrough + "T12:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric" })}` : "Not uploaded",
      tone: throughAgo == null ? "off" : throughAgo > 35 ? "warn" : "ok",
      hint: throughAgo == null ? <Link href="/finance/accounts" className="underline">Upload from Wave</Link> : throughAgo > 35 ? <>P&amp;L is {throughAgo} days behind: <Link href="/finance/accounts" className="underline">upload a newer export</Link></> : `uploaded ${led === 0 ? "today" : `${led} day${led === 1 ? "" : "s"} ago`}`,
    },
    {
      label: "Wave sync",
      value: !waveState ? "Not connected" : waveState.lastError ? "Failing" : sync ? `Synced ${when(sync)}` : "Waiting",
      tone: !waveState ? "off" : waveState.lastError ? "warn" : "ok",
      hint: waveState?.lastError ? waveState.lastError : "balances and invoices, read-only",
    },
    {
      label: "Invoices to match",
      value: h.waveInvoices === 0 ? "No Wave invoices" : `${h.unmatchedInvoices} of ${h.waveInvoices}`,
      tone: h.waveInvoices === 0 ? "off" : h.unmatchedInvoices > 0 ? "warn" : "ok",
      hint: h.unmatchedInvoices > 0 ? "add the Goodshuffle project number in the invoice's PO/SO field in Wave" : h.waveInvoices === 0 ? "Wave isn't used for invoicing" : "every invoice has a contract",
    },
  ];
  const dot = { ok: "bg-stem", warn: "bg-amber", off: "bg-edge-strong" } as const;
  return (
    <section className="card grid divide-edge sm:grid-cols-2 sm:divide-x lg:grid-cols-4" aria-label="Data health">
      {items.map((i) => (
        <div key={i.label} className="border-b border-edge p-4 last:border-b-0 sm:border-b-0">
          <p className="flex items-center gap-2 text-[13px] text-muted"><span className={`size-2 rounded-full ${dot[i.tone]}`} aria-hidden />{i.label}<span className="sr-only">: {i.tone === "ok" ? "up to date" : i.tone === "warn" ? "needs attention" : "not set up"}</span></p>
          <p className="mt-1 text-[15px] font-semibold">{i.value}</p>
          <p className="mt-0.5 text-xs text-muted">{i.hint}</p>
        </div>
      ))}
      {h.undatedContracts + h.unlinkedContracts > 0 && (
        <p className="col-span-full border-t border-edge px-4 py-2 text-xs text-muted">
          {h.undatedContracts > 0 && `${h.undatedContracts} contract${h.undatedContracts === 1 ? " has" : "s have"} no event date. `}
          {h.unlinkedContracts > 0 && `${h.unlinkedContracts} contract${h.unlinkedContracts === 1 ? " isn't" : "s aren't"} matched to a lead (no lead has that Goodshuffle project number).`}
        </p>
      )}
    </section>
  );
}

/** This year's revenue by event month next to last year's. */
function YearOverYear({ y }: { y: Awaited<ReturnType<typeof financeYearOverYear>> }) {
  const max = Math.max(1, ...y.months.flatMap((m) => [m.total, m.prevTotal]));
  const diff = (a: number, b: number) => (b ? `${a >= b ? "+" : "−"}${Math.abs(Math.round(((a - b) / b) * 100))}%` : a ? "new" : "—");
  return (
    <section className="card py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[length:var(--text-section)]">{y.year} against {y.year - 1}</h2>
        <p className="text-sm text-muted">
          {y.soFar ? <>So far this year: <span className="font-semibold text-ink tabular">{cad(y.soFar.total)}</span> vs {cad(y.soFar.prevTotal)} by this date last year ({diff(y.soFar.total, y.soFar.prevTotal)}). </> : null}
          Full year: <span className="font-semibold text-ink tabular">{cad(y.total)}</span> vs {cad(y.prevTotal)} ({diff(y.total, y.prevTotal)})
        </p>
      </div>
      <div className="mt-4 flex h-40 items-end gap-[2px] border-b border-edge" role="img" aria-label={`Revenue by event month, ${y.year} next to ${y.year - 1}; the table view has the numbers`}>
        {y.months.map((m) => (
          <div key={m.month} className="flex h-full flex-1 items-end justify-center gap-[2px]">
            <div className="w-[min(32%,14px)] rounded-t-[3px]" style={{ height: `${(m.prevTotal / max) * 100}%`, background: C.prevYear }} title={`${MONTHS[m.month - 1]} ${y.year - 1}: ${cad(m.prevTotal)}`} />
            <div className="w-[min(32%,14px)] rounded-t-[3px]" style={{ height: `${(m.total / max) * 100}%`, background: C.revenue }} title={`${MONTHS[m.month - 1]} ${y.year}: ${cad(m.total)}`} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[2px] text-center text-xs text-muted">{y.months.map((m) => <span key={m.month} className="flex-1">{MONTHS[m.month - 1]}</span>)}</div>
      <p className="mt-2 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: C.prevYear }} aria-hidden />{y.year - 1}</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: C.revenue }} aria-hidden />{y.year}</span>
        <span>By event date (Goodshuffle has no signing date).</span>
      </p>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-muted hover:text-ink">Table view</summary>
        <table className="mt-2 w-full max-w-lg">
          <thead><tr><th className="th pl-0">Month</th><th className="th text-right">{y.year - 1}</th><th className="th text-right">{y.year}</th><th className="th text-right">Change</th></tr></thead>
          <tbody className="divide-y divide-edge">{y.months.map((m) => <tr key={m.month}><td className="td pl-0">{MONTHS[m.month - 1]}</td><td className="td text-right tabular">{cad(m.prevTotal)}</td><td className="td text-right tabular">{cad(m.total)}</td><td className="td text-right tabular">{diff(m.total, m.prevTotal)}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}

/** Signed contracts with no Wave invoice yet, soonest event first. */
function NotInvoiced({ rows, today }: { rows: Awaited<ReturnType<typeof signedNotInvoiced>>; today: string }) {
  const soon = addDaysToDate(today, 30);
  return (
    <section className="card overflow-hidden">
      <h2 className="px-5 pt-5 text-[length:var(--text-section)]">Signed but not invoiced</h2>
      <p className="px-5 pt-1 text-sm text-muted">Contracts with an event from the last 30 days on and no invoice in Wave. Create the invoice in Wave with the project number in PO/SO.</p>
      <ul className="mt-3 divide-y divide-edge border-t border-edge">
        {rows.slice(0, 25).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
            <span className="w-24 shrink-0 tabular text-muted">{c.eventDate}</span>
            <span className="min-w-0 flex-1 truncate">{c.client ?? c.name ?? "—"} <span className="font-mono text-xs text-muted">{c.project}</span>{c.leadId && <Link href={`/leads/${c.leadId}`} className="ml-2 text-xs text-muted hover:text-ink">{c.recordId}</Link>}</span>
            {c.eventDate && c.eventDate < today ? <span className="chip border-rule bg-surface-2 font-semibold text-ink">Event passed</span> : c.eventDate && c.eventDate <= soon ? <span className="chip border-rule bg-surface-2 font-semibold text-ink">Within 30 days</span> : null}
            <span className="tabular">{cad(c.total ?? 0, false)}</span>
          </li>
        ))}
      </ul>
      {rows.length > 25 && <p className="border-t border-edge px-5 py-2 text-xs text-muted">And {rows.length - 25} more.</p>}
    </section>
  );
}
