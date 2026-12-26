import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { quotesBoard } from "@/server/sales-insights";
import { QUOTE_STEPS } from "@/lib/playbook";
import { fmtDate, fmtMoney, fullName } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { LostReasonPicker } from "./lost-reason";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quotes" };

const STATE = {
  reply: { label: "They replied", tone: "border-rule bg-surface-2 font-semibold text-ink" },
  due: { label: "Follow-up due", tone: "border-rule bg-surface-2 font-semibold text-ink" },
  decide: { label: "Keep or close?", tone: "border-edge-strong bg-card-2 text-ink" },
  waiting: { label: "Waiting", tone: "border-edge bg-card text-muted" },
} as const;

/** Open quotes with the day 2 / 7 / 14 follow-up schedule, and recent losses missing a reason. */
export default async function QuotesPage() {
  const { list, noReason, page } = await withPage((tx, p) => quotesBoard(tx, p.now), "sales:view");
  const canWrite = can(page.session, "leads:write");
  const due = list.filter((q) => q.state === "due" || q.state === "reply");
  const value = list.reduce((s, q) => s + (q.value ?? 0), 0);
  const fmtDay = (d: Date) => d.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Toronto" });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sales"
        title="Quotes"
        description={`Every open quote and its follow-up: day ${QUOTE_STEPS.join(", ")} after it goes out. Each follow-up opens a drafted email or text; nothing is sent until you press send.`}
      />
      <section className="grid gap-3 sm:grid-cols-3">
        <Tile label="Open quotes" value={String(list.length)} sub={value ? `${fmtMoney(value)} quoted` : "—"} />
        <Tile label="Need you today" value={String(due.length)} sub="replies and follow-ups due" />
        <Tile label="Keep or close" value={String(list.filter((q) => q.state === "decide").length)} sub="3 follow-ups, no answer in 3+ weeks" />
      </section>

      <section className="card overflow-hidden">
        {list.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">No open quotes.</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="bg-card-2"><tr><th className="th">Lead</th><th className="th">Event</th><th className="th text-right">Quote</th><th className="th">Sent</th><th className="th">Follow-ups</th><th className="th">Status</th><th className="th" /></tr></thead>
                <tbody className="divide-y divide-edge">
                  {list.map((q) => (
                    <tr key={q.id}>
                      <td className="td"><Link href={`/leads/${q.id}`} className="font-semibold hover:underline">{fullName(q) || q.recordId}</Link><span className="block text-xs text-muted">{q.recordId}{q.ownerName ? ` · ${q.ownerName}` : ""}</span></td>
                      <td className="td">{fmtDate(q.eventDate)}<span className="block max-w-[200px] truncate text-xs text-muted">{q.venueName ?? ""}</span></td>
                      <td className="td text-right tabular">{q.value ? fmtMoney(q.value) : "—"}</td>
                      <td className="td tabular">{q.daysOut} days ago</td>
                      <td className="td"><Dots n={q.followUps} /></td>
                      <td className="td">
                        <span className={`chip ${STATE[q.state].tone}`}>{q.state === "due" && q.step ? `Follow-up ${q.step} due` : STATE[q.state].label}</span>
                        {q.state === "waiting" && q.nextAt && <span className="block text-xs text-muted">next {fmtDay(q.nextAt)}</span>}
                      </td>
                      <td className="td text-right">
                        {canWrite && (q.state === "due" || q.state === "reply") && (
                          <Link href={`/leads/${q.id}?msg=${q.state === "reply" ? "reply" : "quote_follow_up"}#reminder`} className="btn btn-sm">{q.state === "reply" ? "Reply" : "Follow up"} <ArrowRight size={13} aria-hidden /></Link>
                        )}
                        {q.state === "decide" && <Link href={`/leads/${q.id}`} className="btn btn-sm">Open</Link>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-edge md:hidden">
              {list.map((q) => (
                <li key={q.id} className="space-y-1 px-4 py-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/leads/${q.id}`} className="font-semibold hover:underline">{fullName(q) || q.recordId}</Link>
                    <span className="tabular">{q.value ? fmtMoney(q.value) : ""}</span>
                  </div>
                  <p className="text-xs text-muted">{fmtDate(q.eventDate)}{q.venueName ? ` · ${q.venueName}` : ""} · sent {q.daysOut} days ago</p>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`chip ${STATE[q.state].tone}`}>{q.state === "due" && q.step ? `Follow-up ${q.step} due` : STATE[q.state].label}</span>
                    {canWrite && (q.state === "due" || q.state === "reply") && (
                      <Link href={`/leads/${q.id}?msg=${q.state === "reply" ? "reply" : "quote_follow_up"}#reminder`} className="btn btn-sm">{q.state === "reply" ? "Reply" : "Follow up"}</Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {noReason.length > 0 && (
        <section className="card py-3">
          <h2 className="text-[length:var(--text-section)]">Lost without a reason</h2>
          <p className="mt-1 text-sm text-muted">Mostly losses synced from Goodshuffle. A reason for each one makes the <Link href="/insights" className="underline">win/loss insights</Link> useful.</p>
          <ul className="mt-3 divide-y divide-edge text-sm">
            {noReason.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><Link href={`/leads/${l.id}`} className="hover:underline">{fullName(l) || l.recordId}</Link> <span className="text-xs text-muted">{l.recordId} · event {fmtDate(l.eventDate)}</span></span>
                {canWrite && <LostReasonPicker leadId={l.id} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Dots({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label={`${Math.min(n, QUOTE_STEPS.length)} of ${QUOTE_STEPS.length} follow-ups sent`}>
      {QUOTE_STEPS.map((_, i) => <span key={i} className={`h-2 w-2 rounded-none ${i < n ? "bg-stem" : "border border-edge-strong"}`} />)}
      <span className="ml-1 text-xs text-muted tabular">{Math.min(n, 3)}/3</span>
    </span>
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
