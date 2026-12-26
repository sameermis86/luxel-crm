import Link from "next/link";
import { withPage } from "@/server/page";
import { orderBookData } from "@/server/order-book";
import { bookingsByMonth, bookingsByYear } from "@/lib/order-book";
import { dateInTz } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bookings" };

const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Confirmed bookings from the master order list in OneDrive (read-only mirror, refreshed by the daily sync). */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const sp = await searchParams;
  const { rows, last, today } = await withPage(async (tx, p) => ({ ...(await orderBookData(tx)), today: dateInTz(p.now) }), "finance:view");
  const years = bookingsByYear(rows);
  const thisYear = Number(today.slice(0, 4));
  const ahead = years.filter((y) => y.year > thisYear);
  const pick = Number(sp.year) || ahead[0]?.year || thisYear;
  const months = bookingsByMonth(rows, pick);
  const picked = years.find((y) => y.year === pick)?.totals;
  const maxMonth = Math.max(1, ...months.map((m) => m.totals.total));
  const fmtWhen = (d: Date) => d.toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <div>
      <PageHeader
        title="Bookings"
        description={
          last ? (
            <>From the master order list in OneDrive ({last.sourceFile}), synced {fmtWhen(last.createdAt).replace(/\.$/, "")}. Newest booking {last.latestBookedOn ? new Date(last.latestBookedOn + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "unknown"}. {last.rows} rows{last.skipped ? `, ${last.skipped} skipped (quotes or no event date)` : ""}.</>
          ) : "Not synced yet. The daily sync reads the newest order list in OneDrive and shows it here."
        }
      />

      {rows.length === 0 ? (
        <p className="border-t border-rule py-6 text-sm text-muted">No bookings yet. They appear after the first sync from OneDrive.</p>
      ) : (
        <>
          <section aria-labelledby="h-years">
            <h2 id="h-years" className="mb-1 text-[length:var(--text-section)]">By event year</h2>
            <div className="overflow-x-auto">
              <table className="w-full border-t border-rule text-[13px]">
                <thead>
                  <tr className="border-b border-rule"><th className="th pl-0">Event year</th><th className="th text-right">Events</th><th className="th text-right">Total (incl. HST)</th><th className="th text-right">Before HST</th><th className="th text-right">Still owed</th></tr>
                </thead>
                <tbody>
                  {years.map(({ year, totals: t }) => (
                    <tr key={year} className={`border-b border-rule ${year === pick ? "bg-accent-soft" : ""}`}>
                      <td className="td pl-0 font-semibold"><Link href={`/finance/bookings?year=${year}`} className="hover:text-accent" aria-current={year === pick ? "true" : undefined}>{year}{year < thisYear ? " (past)" : year === thisYear ? " (this year)" : ""}</Link></td>
                      <td className="td text-right tabular">{t.events}</td>
                      <td className="td text-right font-semibold tabular">{money(t.total)}</td>
                      <td className="td text-right tabular">{money(t.net)}</td>
                      <td className="td text-right tabular">{money(t.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {ahead.length > 0 && (
              <p className="mt-2 text-[13px] text-muted">
                Booked ahead: <span className="font-semibold text-ink tabular">{money(ahead.reduce((s, y) => s + y.totals.total, 0))}</span> across {ahead.reduce((s, y) => s + y.totals.events, 0)} events after {thisYear}.
              </p>
            )}
          </section>

          <section aria-labelledby="h-months" className="mt-10">
            <h2 id="h-months" className="mb-1 text-[length:var(--text-section)]">{pick} by month</h2>
            <p className="mb-2 text-[13px] text-muted">{picked ? `${picked.events} events, ${money(picked.total)}` : "No bookings this year yet."}</p>
            <table className="w-full border-t border-rule text-[13px]">
              <thead><tr className="border-b border-rule"><th className="th pl-0">Month</th><th className="th text-right">Events</th><th className="th text-right">Total</th><th className="th w-1/3 max-sm:hidden"><span className="sr-only">Share</span></th><th className="th text-right">Still owed</th></tr></thead>
              <tbody>
                {months.map(({ month, totals: t }) => (
                  <tr key={month} className="border-b border-rule">
                    <td className="td pl-0">{MONTHS[month - 1]}</td>
                    <td className={`td text-right tabular ${t.events ? "" : "text-muted"}`}>{t.events || "–"}</td>
                    <td className={`td text-right tabular ${t.events ? "font-semibold" : "text-muted"}`}>{t.events ? money(t.total) : "–"}</td>
                    <td className="td max-sm:hidden" aria-hidden><span className="block h-2 bg-ink" style={{ width: `${(t.total / maxMonth) * 100}%` }} /></td>
                    <td className={`td text-right tabular ${t.balance ? "" : "text-muted"}`}>{t.events ? money(t.balance) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
