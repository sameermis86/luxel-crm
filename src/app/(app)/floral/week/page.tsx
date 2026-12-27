import Link from "next/link";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { floralWeek } from "@/server/floral";
import { formatStems } from "@/lib/floral";
import { addDaysToDate, dateInTz, weekStart } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { AddLine, LineRow, OrderedCells, SwapForm } from "../parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Floral week" };

const fmt = (d: string, o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { ...o, timeZone: "UTC" });
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-CA");
const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

/** One week: the stem order by supplier (needed → rounded to packs → what was ordered) and each event's florist sheet. */
export default async function FloralWeekPage({ searchParams }: { searchParams: Promise<{ start?: string }> }) {
  const sp = await searchParams;
  const d = await withPage(async (tx, p) => {
    const start = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(sp.start ?? "") ? sp.start! : dateInTz(p.now));
    return { w: await floralWeek(tx, start), canEdit: can(p.session, "floral:write") };
  }, "floral:view");
  const { w, canEdit } = d;
  const recipes = w.recipes.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name }));
  const suppliers = [...new Set(w.sheet.map((s) => s.supplier ?? "No supplier set"))];
  const pieces = w.events.reduce((s, e) => s + e.lines.filter((l) => !l.removedAt).length, 0);

  return (
    <div>
      <PageHeader
        title={`Week of ${fmt(w.weekStart)} – ${fmt(w.end, { month: "short", day: "numeric", year: "numeric" })}`}
        description={<>{w.events.length} event{w.events.length === 1 ? "" : "s"} with fresh flowers, {pieces} pieces{w.eventsWithout ? `; ${w.eventsWithout} other event${w.eventsWithout === 1 ? "" : "s"} this week without fresh flowers` : ""}.{w.orderBy && <> <span className="font-semibold text-ink">Order by {fmt(w.orderBy, { weekday: "short", month: "short", day: "numeric" })}.</span></>}{w.cost.cost > 0 && <> Floral cost {money(w.cost.cost)}{w.cost.unpriced.length ? ` (${w.cost.unpriced.length} flowers not priced yet)` : ""}.</>}</>}
        actions={<><Link href={`/floral/week?start=${addDaysToDate(w.weekStart, -7)}`} className="btn-ghost">Previous week</Link><Link href={`/floral/week?start=${addDaysToDate(w.weekStart, 7)}`} className="btn">Next week</Link></>}
      />

      {w.events.length === 0 ? (
        <p className="border-t border-rule py-6 text-sm text-muted">No fresh flowers this week. <Link href="/floral" className="underline">See the weeks ahead</Link>.</p>
      ) : (
        <>
          <section aria-labelledby="h-order" className="mb-10">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="h-order" className="text-[length:var(--text-section)]">Stem order</h2>
              {canEdit && <SwapForm weekStart={w.weekStart} flowers={Object.keys(w.totals).sort()} catalog={w.catalog.map((c) => c.name)} events={w.events.map((e) => ({ id: e.id, label: `${fmt(e.eventDate, { weekday: "short" })} · ${e.client || e.name}` }))} />}
            </div>
            <p className="mb-2 text-[13px] text-muted">Needed is the sum of every piece below. To order is rounded up to the supplier&apos;s pack. Record what you actually ordered; the difference is ordered minus needed.</p>
            {suppliers.map((sup) => {
              const rows = w.sheet.filter((s) => (s.supplier ?? "No supplier set") === sup);
              return (
                <div key={sup} className="mb-6 overflow-x-auto">
                  <h3 className="mb-1 text-[13px] font-semibold">{sup}</h3>
                  <table className="w-full border-t border-rule text-[13px]">
                    <thead><tr className="border-b border-rule"><th className="th pl-0">Flower</th><th className="th text-right">Needed</th><th className="th text-right">Pack</th><th className="th text-right">To order</th><th className="th text-right">Order by</th><th className="th text-right">Ordered</th><th className="th">From</th><th className="th pr-0"><span className="sr-only">Save</span></th><th className="th text-right">Difference</th></tr></thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.flower} className="border-b border-rule">
                          <td className="td pl-0">{r.flower}{!r.inCatalog && <span className="text-muted"> (not in catalog)</span>}</td>
                          <td className="td text-right font-semibold tabular">{num(r.needed)}<span className="font-normal text-muted"> {r.unit === "bunch" ? "bunches" : "stems"}</span></td>
                          <td className="td text-right tabular text-muted">{r.pack}</td>
                          <td className="td text-right tabular">{num(r.suggested)}{r.unitCost != null && r.suggested > 0 ? <span className="block text-xs text-muted">{money(r.unitCost * r.suggested)}</span> : null}</td>
                          <td className="td text-right whitespace-nowrap tabular">{r.orderBy ? fmt(r.orderBy, { weekday: "short", month: "short", day: "numeric" }) : "–"}</td>
                          <OrderedCells weekStart={w.weekStart} flower={r.flower} ordered={r.ordered} supplier={r.supplier} canEdit={canEdit} />
                          <td className={`td text-right tabular ${r.difference != null && r.difference < 0 ? "font-semibold" : "text-muted"}`}>{r.difference == null ? "–" : `${r.difference > 0 ? "+" : ""}${num(r.difference)}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </section>

          <section aria-labelledby="h-sheets">
            <h2 id="h-sheets" className="mb-1 text-[length:var(--text-section)]">Florist sheets</h2>
            <p className="mb-3 text-[13px] text-muted">Read from each couple&apos;s invoice (OneDrive invoices folder) with the recipe library. Change flowers and colours per couple; a saved line is the team&apos;s and the sync won&apos;t change it.</p>
            {w.events.map((e) => (
              <article key={e.id} className="mb-8 border-t border-rule pt-3">
                <h3 className="text-[15px] font-semibold"><span className="tabular">{fmt(e.eventDate, { weekday: "short", month: "short", day: "numeric" })}</span> · {e.client || e.name}</h3>
                <p className="mb-1 text-[13px] text-muted">{[e.venue, `Goodshuffle ${e.project}`].filter(Boolean).join(" · ")} · <Link href={`/ops/events/${e.id}`} className="underline underline-offset-2">Event board</Link></p>
                {e.invoice?.notes && <p className="mb-1 border-l-2 border-ink pl-2 text-[13px]"><span className="font-semibold">Invoice notes:</span> {e.invoice.notes}</p>}
                {e.invoice && <p className="mb-1 text-xs text-muted">From {e.invoice.sourceFile}{e.invoice.invoiceDate ? `, invoice dated ${fmt(e.invoice.invoiceDate, { month: "short", day: "numeric", year: "numeric" })}` : ""}</p>}
                {e.cost.cost > 0 && (
                  <p className="mb-1 text-[13px]">Floral cost <span className="font-semibold tabular">{money(e.cost.cost)}</span>{e.contractTotal ? <span className="text-muted"> · {Math.round((e.cost.cost / e.contractTotal) * 100)}% of the {money(e.contractTotal)} contract</span> : null}{e.cost.unpriced.length ? <span className="text-muted"> · not priced: {e.cost.unpriced.join(", ")}</span> : null}</p>
                )}
                <ul>
                  {e.lines.map((l) => (
                    <LineRow key={l.id} canEdit={canEdit} recipes={recipes} line={{ id: l.id, name: l.name, quantity: l.quantity, recipeId: l.recipeId, stemsText: formatStems(l.stems), instructions: l.instructions, source: l.source, edited: l.edited, removed: !!l.removedAt, needsRecipe: !l.recipeId && Object.keys(l.stems).length === 0, fromGs: !!l.opsItemId }} />
                  ))}
                </ul>
                {canEdit && <AddLine eventId={e.id} recipes={recipes} />}
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
