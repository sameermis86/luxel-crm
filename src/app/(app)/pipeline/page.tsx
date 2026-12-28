import Link from "next/link";
import { sql } from "drizzle-orm";
import { leads } from "@/db/schema";
import { withPage } from "@/server/page";
import { listLeads } from "@/server/leads/queries";
import { leadWhere, leadsHref, type LeadFilter } from "@/lib/lead-filters";
import { PIPELINE } from "@/lib/metrics";
import { PageHeader } from "@/components/page-header";
import { can } from "@/server/auth";
import { checklistsFor } from "@/server/checklist";
import { StageChecklist } from "@/components/stage-checklist";

export const dynamic = "force-dynamic";

const PER = 40;
const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const day = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "2-digit", timeZone: "UTC" });

/** Open leads by stage: count and value per column; cards carry name, date and value only. Soonest event first. */
export default async function PipelinePage() {
  const { cols, checks, canWrite } = await withPage(async (tx, p) => {
    const cols = await Promise.all(
      PIPELINE.map(async (st) => {
        const f: LeadFilter = { status: st.statuses };
        const [{ rows, total }, [sum]] = await Promise.all([
          listLeads(tx, f, p.wc, { sort: "event_date", dir: "asc", page: 1, per: PER }),
          tx.select({ v: sql<number>`coalesce(sum(coalesce(${leads.quoteValue}, ${leads.estimateTotal})), 0)::float`, priced: sql<number>`count(coalesce(${leads.quoteValue}, ${leads.estimateTotal}))::int` }).from(leads).where(leadWhere(f, p.wc)),
        ]);
        return { ...st, total, value: Number(sum.v), priced: sum.priced, href: leadsHref(f, { sort: "event_date", dir: "asc" }), rows };
      }),
    );
    const checks = await checklistsFor(tx, p.settings.playbook.stageChecklist, cols.flatMap((c) => c.rows.map((r) => ({ id: r.id, status: r.status }))));
    return { cols, checks, canWrite: can(p.session, "leads:write") };
  }, "sales:view");
  const open = cols.reduce((s, c) => s + c.total, 0);
  const value = cols.reduce((s, c) => s + c.value, 0);

  return (
    <div>
      <PageHeader title="Pipeline" description={<><span className="font-semibold text-ink tabular">{open}</span> open leads · <span className="font-semibold text-ink tabular">{money(value)}</span> in quotes and estimates</>} />
      <div className="-mx-4 flex snap-x snap-mandatory gap-6 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0 lg:grid lg:grid-cols-5 lg:overflow-visible">
        {cols.map((c) => (
          <section key={c.key} aria-labelledby={`col-${c.key}`} className="w-[78vw] max-w-[300px] shrink-0 snap-start lg:w-auto lg:max-w-none">
            <header className="border-b-2 border-ink pb-1.5">
              <h2 id={`col-${c.key}`} className="flex items-baseline justify-between text-[13px]">
                <Link href={c.href} className="inline-flex min-h-11 min-w-11 items-center hover:text-accent sm:min-h-0">{c.label}</Link>
                <span className="tabular">{c.total}</span>
              </h2>
              <p className="text-xs text-muted tabular">{c.value ? money(c.value) : "No values yet"}{c.priced < c.total && c.value ? ` · ${c.total - c.priced} unpriced` : ""}</p>
            </header>
            {c.rows.length === 0 ? (
              <p className="py-4 text-[13px] text-muted">Nobody at this stage.</p>
            ) : (
              <ul>
                {c.rows.map((r) => {
                  const v = r.quoteValue ?? r.estimateTotal;
                  return (
                    <li key={r.id} className="border-b border-rule">
                      <Link href={`/leads/${r.id}`} className="block min-h-11 pt-2 pb-1.5 hover:text-accent">
                        <span className="block truncate text-[13px] font-semibold">{[r.firstName, r.lastName].filter(Boolean).join(" ") || "No name given"}</span>
                        <span className="flex justify-between text-xs tabular">
                          <span className={r.eventDate ? "" : "text-muted"}>{r.eventDate ? day(r.eventDate) : "No date"}</span>
                          <span className={v ? "" : "text-muted"}>{v ? money(v) : "—"}</span>
                        </span>
                      </Link>
                      {checks.get(r.id) && <StageChecklist leadId={r.id} state={checks.get(r.id)!} canWrite={canWrite} compact />}
                    </li>
                  );
                })}
              </ul>
            )}
            {c.total > c.rows.length && <Link href={c.href} className="mt-1 inline-flex min-h-11 items-center text-[13px] text-muted hover:text-ink">All {c.total}</Link>}
          </section>
        ))}
      </div>
    </div>
  );
}
