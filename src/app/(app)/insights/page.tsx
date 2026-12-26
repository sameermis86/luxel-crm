import Link from "next/link";
import { withPage } from "@/server/page";
import { winLoss, type WinLossRow } from "@/server/sales-insights";
import { toolFunnel } from "@/server/funnel";
import { LOST_REASON_LABELS } from "@/lib/status";
import { titleCase } from "@/lib/format";
import { C } from "@/lib/chart-colors";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Win/loss insights" };

const RANGES = { "6m": { label: "6 months", days: 183 }, "12m": { label: "12 months", days: 365 }, "24m": { label: "2 years", days: 730 } } as const;
const pct = (r: number | null) => (r == null ? "—" : `${Math.round(r * 100)}%`);

/** Why we win and lose: decided leads (Won or Lost) by source, venue, budget, event type and reply speed. */
export default async function InsightsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const sp = await searchParams;
  const range = (sp.range && sp.range in RANGES ? sp.range : "12m") as keyof typeof RANGES;
  const { w, funnel } = await withPage(async (tx, p) => ({
    w: await winLoss(tx, new Date(p.now.getTime() - RANGES[range].days * 86_400_000), p.now),
    funnel: await toolFunnel(tx, "estimator", new Date(p.now.getTime() - 30 * 86_400_000), p.now),
  }), "sales:view");
  const decided = w.total.won + w.total.lost;
  const lostTotal = w.reasons.reduce((s, [, n]) => s + n, 0);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sales"
        title="Win/loss insights"
        description="Leads that inquired in the period and are now Won or Lost. Small groups swing a lot: read them as hints, not facts."
        actions={
          <nav className="seg" aria-label="Period">
            {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => <Link key={k} href={`/insights?range=${k}`} aria-current={k === range ? "page" : undefined} className="seg-item">{RANGES[k].label}</Link>)}
          </nav>
        }
      />
      <section className="grid gap-3 sm:grid-cols-3">
        <Tile label="Win rate, all decided leads" value={pct(w.total.rate)} sub={`${w.total.won} won of ${decided}`} />
        <Tile label="Win rate once quoted" value={pct(w.quoted.rate)} sub={`${w.quoted.won} won of ${w.quoted.won + w.quoted.lost} quotes`} />
        <Tile label="Top reason we lose" value={w.reasons[0] ? (w.reasons[0][0] === "not_given" ? "Not recorded" : LOST_REASON_LABELS[w.reasons[0][0] as keyof typeof LOST_REASON_LABELS]) : "—"} sub={w.reasons[0] ? `${w.reasons[0][1]} of ${lostTotal} losses` : "—"} />
      </section>

      <EstimatorFunnel f={funnel} />

      {decided === 0 ? (
        <p className="card px-5 py-10 text-center text-sm text-muted">No decided leads in this period yet.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Breakdown title="By how fast we first replied" rows={w.bySpeed} label={(k) => k} note="The clearest lever: compare the first rows with the last." />
          <section className="card py-3">
            <h2 className="text-[length:var(--text-section)]">Why we lost</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {w.reasons.map(([k, n]) => (
                <li key={k}>
                  <div className="flex justify-between gap-2"><span>{k === "not_given" ? <span className="text-muted">Not recorded</span> : LOST_REASON_LABELS[k as keyof typeof LOST_REASON_LABELS]}</span><span className="tabular text-muted">{n} · {pct(n / lostTotal)}</span></div>
                  <div className="mt-1 h-2 rounded-none bg-card-2"><div className="h-2 rounded-none" style={{ width: `${(n / lostTotal) * 100}%`, background: C.lost }} /></div>
                </li>
              ))}
            </ul>
            {w.reasons.some(([k]) => k === "not_given") && <p className="mt-3 text-xs text-muted">Fill in missing reasons on the <Link href="/quotes" className="underline">Quotes</Link> page.</p>}
          </section>
          <Breakdown title="By lead source" rows={w.bySource} label={titleCase} />
          <Breakdown title="By budget or quote size" rows={w.byBudget} label={(k) => k} />
          <Breakdown title="By event type" rows={w.byType} label={titleCase} />
          <Breakdown title="By venue (2+ decided leads)" rows={w.byVenue} label={(k) => w.byVenue.find((v) => v.key === k)?.label ?? k} link={(k) => `/venues/${encodeURIComponent(k)}`} />
        </div>
      )}
    </div>
  );
}

function Breakdown({ title, rows, label, note, link }: { title: string; rows: WinLossRow[]; label: (k: string) => string; note?: string; link?: (k: string) => string }) {
  return (
    <section className="card py-3">
      <h2 className="text-[length:var(--text-section)]">{title}</h2>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
      {rows.length === 0 ? <p className="mt-3 text-sm text-muted">Not enough data.</p> : (
        <table className="mt-3 w-full text-sm">
          <thead><tr><th className="th pl-0">Group</th><th className="th text-right">Won</th><th className="th text-right">Lost</th><th className="th w-[38%]">Win rate</th></tr></thead>
          <tbody className="divide-y divide-edge">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="td pl-0">{link ? <Link href={link(r.key)} className="hover:underline">{label(r.key)}</Link> : label(r.key)}</td>
                <td className="td text-right tabular">{r.won}</td>
                <td className="td text-right tabular">{r.lost}</td>
                <td className="td">
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-none bg-card-2"><div className="h-2 rounded-none" style={{ width: `${(r.rate ?? 0) * 100}%`, background: C.won }} /></div>
                    <span className="w-9 text-right text-xs tabular">{pct(r.rate)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card py-3">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-1 text-[length:var(--text-figure)] font-semibold leading-none tabular">{value}</p>
      <p className="mt-1.5 text-xs text-muted">{sub}</p>
    </div>
  );
}

/** Website estimator, last 30 days: distinct anonymous visits reaching each step (no personal data). */
function EstimatorFunnel({ f }: { f: Awaited<ReturnType<typeof toolFunnel>> }) {
  const started = f.rows.find((r) => r.key === "started")?.visits ?? 0;
  const max = Math.max(1, ...f.rows.map((r) => r.visits));
  return (
    <section className="card py-3">
      <h2 className="text-[length:var(--text-section)]">Website estimator: where visitors stop</h2>
      <p className="mt-1 text-sm text-muted">
        Last 30 days, counted as anonymous visits (no names or emails).
        {f.since ? ` Counting since ${new Date(f.since).toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", year: "numeric" })}.` : " No visits recorded yet: counting starts once the new estimator code is on the website."}
      </p>
      {started > 0 && (
        <ol className="mt-3 space-y-1.5 text-sm">
          {f.rows.map((r) => (
            <li key={r.key} className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3">
              <span className="truncate">{r.label}</span>
              <span className="h-2.5 rounded-none bg-card-2" aria-hidden><span className="block h-full rounded-none" style={{ width: `${(r.visits / max) * 100}%`, background: C.revenue }} /></span>
              <span className="w-28 text-right tabular">
                {r.visits}
                {r.ofStarted != null && r.key !== "viewed" && <span className="ml-1 text-xs text-muted">· {pct(r.ofStarted)}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {started > 0 && <p className="mt-2 text-xs text-muted">Percentages are of visits that started. The biggest drop between two rows is where to work next.</p>}
    </section>
  );
}
