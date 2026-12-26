import Link from "next/link";
import { withPage } from "@/server/page";
import { financeHealth, financeReceivables } from "@/server/finance";
import { dateInTz } from "@/lib/dates";
import { AGING_BUCKETS, AGING_LABELS, paymentReminderDraft, type AgingBucket } from "@/lib/finance";
import { PageHeader } from "@/components/page-header";
import { DraftReminder } from "./reminder";

export const dynamic = "force-dynamic";
export const metadata = { title: "Receivables" };

const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 2 });
const short = (d: string | null) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "—");

/**
 * Money owed: Wave invoices with an amount due (when Wave is used for invoicing) and Goodshuffle balances.
 * Reminders are drafts a person copies and sends; nothing is sent from here.
 */
export default async function ReceivablesPage() {
  const d = await withPage(async (tx, p) => {
    const today = dateInTz(p.now);
    const f = p.settings.forecast;
    const r = await financeReceivables(tx, today, { dueDaysBefore: f.balanceDueDaysBeforeEvent, dueSoonDays: f.dueSoonDays });
    const health = await financeHealth(tx);
    return { r, health, today, sender: p.session.name.split(/\s+/)[0] || p.session.name, dueDaysBefore: f.balanceDueDaysBeforeEvent };
  }, "finance:view");
  const { r, health, today, sender, dueDaysBefore } = d;
  const useWave = health.waveInvoices > 0;
  const dueRule = dueDaysBefore === 0 ? "on the event date" : `${dueDaysBefore} day${dueDaysBefore === 1 ? "" : "s"} before the event`;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Receivables"
        description={`What clients still owe. ${useWave ? "Wave invoices by due date, and " : ""}Goodshuffle balances, due ${dueRule}. Amounts are as of the last Wave sync and Goodshuffle import.`}
      />

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Totals">
        {useWave && <Kpi label="Owed on Wave invoices" value={cad(r.wave.total)} sub={`${r.wave.items.length} invoice${r.wave.items.length === 1 ? "" : "s"} · ${r.wave.overdue.length} overdue`} />}
        <Kpi label="Goodshuffle balances" value={cad(r.goodshuffle.total)} sub={`${r.goodshuffle.items.length} contract${r.goodshuffle.items.length === 1 ? "" : "s"} · ${r.goodshuffle.overdue.length} past due`} />
        <Kpi label={`Due before events in the next ${daysLabel(today, r.dueSoonEnd)}`} value={cad(r.dueSoonTotal)} sub={`${r.dueSoon.length} event${r.dueSoon.length === 1 ? "" : "s"} through ${short(r.dueSoonEnd)}`} />
      </section>

      {useWave && <Aging title="Wave invoices by age" aging={r.wave.aging} />}
      <Aging title="Goodshuffle balances by age" aging={r.goodshuffle.aging} note={`Age counts from the due date: ${dueRule}. Change it in Settings → Finance.`} />

      <section className="card overflow-hidden">
        <h2 className="px-5 pt-5 text-[length:var(--text-section)]">Balance due before the event</h2>
        <p className="px-5 pt-1 text-sm text-muted">Events from today through {short(r.dueSoonEnd)} that still have a balance in Goodshuffle.</p>
        <List
          empty="No upcoming events with a balance."
          rows={r.dueSoon.map((g) => ({
            key: g.id,
            date: g.eventDate,
            title: g.client ?? g.name ?? `Project ${g.project}`,
            sub: <>Project <span className="font-mono">{g.project}</span>{g.leadId && <> · <Link href={`/leads/${g.leadId}`} className="hover:text-ink">{g.recordId}</Link></>}</>,
            amount: g.balance,
            extra: g.due && g.due < today ? <span className="chip border-rule bg-surface-2 font-semibold text-ink">Was due {short(g.due)}</span> : g.due ? <span className="text-xs text-muted">Due {short(g.due)}</span> : null,
            draft: paymentReminderDraft({ client: g.client, amountDue: g.balance, eventDate: g.eventDate, dueDate: g.due, senderName: sender }),
            to: g.emailOptOut ? null : g.email,
          }))}
        />
      </section>

      {useWave && (
        <section className="card overflow-hidden">
          <h2 className="px-5 pt-5 text-[length:var(--text-section)]">Overdue Wave invoices</h2>
          <List
            empty="No overdue invoices."
            rows={r.wave.overdue
              .slice()
              .sort((a, b) => b.daysLate - a.daysLate)
              .map((w) => ({
                key: w.id,
                date: w.dueDate,
                title: <>{w.viewUrl ? <a href={w.viewUrl} target="_blank" rel="noreferrer" className="hover:underline">#{w.invoiceNumber}</a> : `#${w.invoiceNumber}`} {w.customerName ?? ""}</>,
                sub: <>{w.daysLate} day{w.daysLate === 1 ? "" : "s"} late · {w.status.toLowerCase()}{w.project ? <> · project <span className="font-mono">{w.project}</span></> : null}{w.leadId && <> · <Link href={`/leads/${w.leadId}`} className="hover:text-ink">{w.recordId}</Link></>}</>,
                amount: w.amountDue,
                extra: null,
                draft: paymentReminderDraft({ client: w.customerName, amountDue: w.amountDue, invoiceNumber: w.invoiceNumber, dueDate: w.dueDate, senderName: sender }),
                to: w.emailOptOut ? null : w.email,
              }))}
          />
        </section>
      )}

      <section className="card overflow-hidden">
        <h2 className="px-5 pt-5 text-[length:var(--text-section)]">Past events with a balance</h2>
        <p className="px-5 pt-1 text-sm text-muted">Goodshuffle still shows an amount due. If it was paid outside Goodshuffle, update it there and re-import.</p>
        <List
          empty="No past events with a balance."
          rows={r.goodshuffle.overdue
            .filter((g) => g.eventDate && g.eventDate < today)
            .sort((a, b) => b.daysLate - a.daysLate)
            .map((g) => ({
              key: g.id,
              date: g.eventDate,
              title: g.client ?? g.name ?? `Project ${g.project}`,
              sub: <>{g.daysLate} day{g.daysLate === 1 ? "" : "s"} past due · project <span className="font-mono">{g.project}</span>{g.leadId && <> · <Link href={`/leads/${g.leadId}`} className="hover:text-ink">{g.recordId}</Link></>}</>,
              amount: g.balance,
              extra: null,
              draft: paymentReminderDraft({ client: g.client, amountDue: g.balance, eventDate: g.eventDate, senderName: sender }),
              to: g.emailOptOut ? null : g.email,
            }))}
        />
      </section>

      <p className="text-xs text-muted">
        Reminders are drafts: review, edit and send them from your own email. Clients who unsubscribed from email get no &quot;Open in my email&quot; button.
        {!useWave && " Wave isn't used for invoicing yet, so only Goodshuffle balances are shown."}
      </p>
    </div>
  );
}

function daysLabel(from: string, to: string) {
  const n = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  return `${n} days`;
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

function Aging({ title, aging, note }: { title: string; aging: Record<AgingBucket, { amount: number; count: number }>; note?: string }) {
  const total = AGING_BUCKETS.reduce((a, b) => a + aging[b].amount, 0);
  return (
    <section className="card py-3">
      <h2 className="text-[length:var(--text-section)]">{title}</h2>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {AGING_BUCKETS.map((b) => (
          <div key={b} className={`rounded-[var(--radius-control)] border p-3 ${b === "current" ? "border-edge" : aging[b].amount > 0 ? "border-rule bg-surface-2" : "border-edge"}`}>
            <p className="text-xs text-muted">{AGING_LABELS[b]}</p>
            <p className="mt-1 text-[length:var(--text-section)] font-semibold tabular">{cad(aging[b].amount)}</p>
            <p className="text-xs text-muted">{aging[b].count} · {total ? Math.round((aging[b].amount / total) * 100) : 0}%</p>
          </div>
        ))}
      </div>
    </section>
  );
}

type Row = { key: string; date: string | null; title: React.ReactNode; sub: React.ReactNode; amount: number; extra: React.ReactNode; draft: { subject: string; body: string }; to: string | null };

function List({ rows, empty }: { rows: Row[]; empty: string }) {
  if (rows.length === 0) return <p className="px-5 py-8 text-center text-sm text-muted">{empty}</p>;
  return (
    <ul className="mt-3 divide-y divide-edge border-t border-edge">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3">
          <span className="w-24 shrink-0 text-sm tabular text-muted">{short(r.date)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{r.title}</p>
            <p className="text-xs text-muted">{r.sub}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <span className="text-sm font-semibold tabular">{cad(r.amount)}</span>
            {r.extra}
          </div>
          <div className="basis-full sm:pl-28"><DraftReminder subject={r.draft.subject} body={r.draft.body} to={r.to} /></div>
        </li>
      ))}
    </ul>
  );
}
