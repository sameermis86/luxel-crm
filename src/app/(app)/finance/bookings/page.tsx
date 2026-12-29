import Link from "next/link";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { orderBookData } from "@/server/order-book";
import { bookingPace, bookingShape, bookingsByMonth, bookingsByYear, busyDates, busyWindows, cashDue, forwardBook, topVenues } from "@/lib/order-book";
import { dateInTz } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import type { WonCheck } from "@/server/won";
import { MovedBackReview, WonCheckPanel } from "./won-check";
import { movedBackForReview } from "@/server/won";
import { C } from "@/lib/chart-colors";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bookings" };

const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Confirmed bookings from the master order list in OneDrive (read-only mirror, refreshed by the daily sync). */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const sp = await searchParams;
  const { rows, last, today, review, canWin } = await withPage(async (tx, p) => ({ ...(await orderBookData(tx)), today: dateInTz(p.now), review: await movedBackForReview(tx), canWin: can(p.session, "leads:write") }), "finance:view");
  const won = (last?.wonCheck as WonCheck | null) ?? null;
  const years = bookingsByYear(rows);
  const thisYear = Number(today.slice(0, 4));
  const ahead = years.filter((y) => y.year > thisYear);
  const pick = Number(sp.year) || ahead[0]?.year || thisYear;
  const months = bookingsByMonth(rows, pick);
  const picked = years.find((y) => y.year === pick)?.totals;
  const maxMonth = Math.max(1, ...months.map((m) => m.totals.total));
  const pace = bookingPace(rows, today);
  const shape = bookingShape(rows, today);
  const fwd = forwardBook(rows, today);
  const cash = cashDue(rows, today);
  const busy = busyDates(rows, today);
  const windows = busyWindows(rows, today);
  const venues = topVenues(rows, today);
  const maxPace = Math.max(1, ...pace.series.map((m) => m.value));
  const monthName = (m: string) => new Date(m + "-15T12:00:00Z").toLocaleDateString("en-CA", { month: "short", year: "2-digit", timeZone: "UTC" });
  const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
  const wd = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" });
  const md = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
  const fmtRange = (a: string, b: string) => `${md(a)} – ${a.slice(5, 7) === b.slice(5, 7) ? b.slice(8).replace(/^0/, "") : md(b)}${a.slice(0, 4) !== today.slice(0, 4) || b.slice(0, 4) !== a.slice(0, 4) ? `, ${b.slice(0, 4)}` : ""}`;
  const fmtDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const fmtWhen = (d: Date) => d.toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <div>
      <PageHeader
        title="Bookings"
        description={
          last ? (
            <span title={`${last.sourceFile} · ${last.rows} rows${last.skipped ? `, ${last.skipped} skipped (quotes or no event date)` : ""}`}>Order list synced {fmtWhen(last.createdAt).replace(/\.$/, "")}</span>
          ) : "Not synced yet"
        }
      />
      {won?.movedBack && <WonCheckPanel check={won} />}
      {review.length > 0 && <MovedBackReview leads={review} canWin={canWin} />}

      {rows.length === 0 ? (
        <p className="border-t border-rule py-6 text-sm text-muted">No bookings yet. They appear after the first sync from OneDrive.</p>
      ) : (
        <>
          {/* leadership view: pace of new bookings, the book ahead, cash and capacity */}
          <section aria-labelledby="h-pace" className="mb-10">
            <h2 id="h-pace" className="sr-only">Key figures</h2>
            <dl className="grid grid-cols-2 border-t border-rule sm:grid-cols-3 lg:grid-cols-6">
              <Fig label="Booked this year" value={money(pace.ytd.value)} sub={`${pace.ytd.count} bookings`} />
              <Fig label="Monthly pace" value={money(pace.trailing3.value)} sub={`last 3 months · ${pace.trailing3.count}/mo`} />
              <Fig label="Annual run rate" value={money(pace.runRate)} sub={`last 12 months ${money(pace.last12)}`} />
              <Fig label="Next 90 days" value={money(fwd[0].value)} sub={`${fwd[0].events} events · ${money(fwd[0].balance)} to collect`} />
              <Fig label="Typical booking" value={shape.medianValue != null ? money(shape.medianValue) : "–"} sub={shape.avgValue != null ? `average ${money(shape.avgValue)}` : "–"} />
              <Fig label="Booked ahead" value={shape.medianLeadDays != null ? `${Math.round(shape.medianLeadDays / 30.4)} mo` : "–"} sub={`${pct(shape.over6Months)} book 6+ months out`} />
            </dl>
          </section>

          <section aria-labelledby="h-runrate" className="mb-10">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="h-runrate" className="text-[length:var(--text-section)]">New bookings by month signed</h2>
              <span className="text-[13px] text-muted">by booked date, all event years; {monthName(pace.series.at(-1)!.month)} so far</span>
            </div>
            <table className="w-full border-t border-rule text-[13px]">
              <caption className="sr-only">Value and number of bookings signed each month, last 12 months</caption>
              <thead><tr className="border-b border-rule"><th className="th pl-0">Month</th><th className="th text-right">Bookings</th><th className="th text-right">Value</th><th className="th w-1/2 max-sm:hidden"><span className="sr-only">Bar</span></th></tr></thead>
              <tbody>
                {pace.series.map((m, i) => (
                  <tr key={m.month} className="border-b border-rule">
                    <td className="td pl-0 whitespace-nowrap">{monthName(m.month)}{i === pace.series.length - 1 ? <span className="text-muted"> (to date)</span> : null}</td>
                    <td className={`td text-right tabular ${m.count ? "" : "text-muted"}`}>{m.count || "–"}</td>
                    <td className={`td text-right tabular ${m.count ? "font-semibold" : "text-muted"}`}>{m.count ? money(m.value) : "–"}</td>
                    <td className="td max-sm:hidden" aria-hidden><span className="block h-2" style={{ width: `${(m.value / maxPace) * 100}%`, background: i === pace.series.length - 1 ? C.prevYear : C.ink }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="mb-10 grid gap-x-12 gap-y-10 lg:grid-cols-3">
            <section aria-labelledby="h-cash">
              <h2 id="h-cash" className="mb-1 text-[length:var(--text-section)]">Cash to collect</h2>
              <p className="mb-2 text-[13px] text-muted">Balances owed, by event month</p>
              <table className="w-full border-t border-rule text-[13px]">
                <tbody>
                  {cash.map((c) => (
                    <tr key={c.month} className="border-b border-rule"><td className="td pl-0">{monthName(c.month)}</td><td className="td text-right tabular text-muted">{c.events ? `${c.events} events` : "–"}</td><td className={`td pr-0 text-right tabular ${c.balance ? "font-semibold" : "text-muted"}`}>{c.balance ? money(c.balance) : "–"}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[13px] text-muted">Next 6 months and next year: {money(fwd[1].balance)} and {money(fwd[2].balance)} still owed.</p>
            </section>

            <section aria-labelledby="h-busy">
              <h2 id="h-busy" className="mb-1 text-[length:var(--text-section)]">Busy dates ahead</h2>
              <p className="mb-2 text-[13px] text-muted">{busy.daysWith2} days with 2+ events, {busy.daysWith3} with 3+; peak {busy.peak} on one day</p>
              {windows.length === 0 ? <p className="border-t border-rule py-3 text-[13px] text-muted">No date has two events yet.</p> : (
                <ul className="border-t border-rule text-[13px]">
                  {windows.map((w) => (
                    <li key={w.start} className="border-b border-rule py-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium tabular">{fmtRange(w.start, w.end)}</span>
                        <span className="tabular text-muted"><span className="font-semibold text-ink">{w.events}</span> events · {money(w.value)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {w.days.map((d) => (
                          <span key={d.date} className={`chip tabular ${d.busy ? "bg-warn-soft! text-warn font-semibold" : d.events ? "" : "text-faint"}`} title={fmtDay(d.date)}>
                            {wd(d.date)} {d.events}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="h-venues">
              <h2 id="h-venues" className="mb-1 text-[length:var(--text-section)]">Top venues ahead</h2>
              <p className="mb-2 text-[13px] text-muted">Share of upcoming booked value</p>
              <table className="w-full border-t border-rule text-[13px]">
                <tbody>
                  {venues.map((v) => (
                    <tr key={v.venue} className="border-b border-rule"><td className="td max-w-[160px] truncate pl-0" title={v.venue}>{v.venue}</td><td className="td text-right tabular text-muted">{v.events}</td><td className="td text-right tabular">{money(v.value)}</td><td className="td pr-0 text-right font-semibold tabular">{pct(v.share)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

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
                    <td className="td max-sm:hidden" aria-hidden><span className="block h-2" style={{ width: `${(t.total / maxMonth) * 100}%`, background: C.ink }} /></td>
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

function Fig({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="border-b border-rule py-3 pr-4">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5 figure text-[26px] leading-tight">{value}</dd>
      <dd className="text-xs text-muted">{sub}</dd>
    </div>
  );
}
