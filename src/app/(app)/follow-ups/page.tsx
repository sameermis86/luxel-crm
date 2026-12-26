import Link from "next/link";
import { withPage } from "@/server/page";
import { myFollowUps, myLeadsWithoutFollowUp, newUnassignedLeads, type FollowUpRow } from "@/server/followups";
import { can } from "@/server/auth";
import { StatusPill } from "@/components/badges";
import { fmtDate, fmtShortDateTime, fmtRelative, fullName } from "@/lib/format";
import type { Status } from "@/db/schema";
import { DoneButton } from "./done-button";
import { remindableLeadIds } from "@/server/sms";
import { emailRemindersConfigured } from "@/server/email-reminders";
import { PageHeader } from "@/components/page-header";
import { clientCareQueue } from "@/server/playbook";
import { dateInTz } from "@/lib/dates";
import { PURPOSE_LABELS } from "@/lib/playbook";

export const dynamic = "force-dynamic";

export default async function FollowUpsPage() {
  const data = await withPage(async (tx, p) => {
    const f = await myFollowUps(tx, p.session.userId, p.now, p.settings.businessHours.timezone);
    const none = await myLeadsWithoutFollowUp(tx, p.session.userId);
    const ids = [...f.overdue, ...f.today, ...f.upcoming.slice(0, 50)].map((r) => r.leadId).concat(none.map((l) => l.id));
    const remindable = can(p.session, "leads:write") ? await remindableLeadIds(tx, [...new Set(ids)], p.now, p.settings, emailRemindersConfigured()) : new Set<string>();
    return {
      ...f,
      remindable,
      none,
      unassigned: can(p.session, "leads:read_all") ? await newUnassignedLeads(tx) : [],
      care: await clientCareQueue(tx, p.now, dateInTz(p.now)),
    };
  }, "sales:view");
  const { overdue, today, upcoming, none, unassigned, remindable, page, care } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sales & CRM"
        title="My follow-ups"
        description={<><span className="font-semibold text-warn">{overdue.length} overdue</span> · {today.length} due today · {upcoming.length} upcoming</>}
        actions={<Link href="/leads?owner=me&awaiting=1" className="btn">All my leads awaiting follow-up</Link>}
      />

      <Section title="Overdue" tone="bloom" rows={overdue} now={page.now} empty="Nothing overdue." remindable={remindable} />
      <Section title="Due today" tone="ink" rows={today} now={page.now} empty="Nothing else due today." remindable={remindable} />
      <Section title="Upcoming" tone="muted" rows={upcoming.slice(0, 50)} now={page.now} empty="Nothing scheduled." remindable={remindable} />

      {none.length > 0 && (
        <section className="card py-3">
          <h2 className="text-xl font-semibold text-ink">My open leads with no follow-up <span className="text-sm text-muted">({none.length})</span></h2>
          <ul className="mt-2 divide-y divide-edge text-sm">
            {none.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                <Link href={`/leads/${l.id}`} className="hover:underline"><span className="text-muted tabular">{l.recordId}</span> {fullName(l)}</Link>
                <span className="flex items-center gap-2"><StatusPill status={l.status as Status} />{remindable.has(l.id) && <Link href={`/leads/${l.id}?remind=1#reminder`} className="btn btn-sm">Remind</Link>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {care.length > 0 && (
        <section className="card py-3">
          <h2 className="text-xl">Client care <span className="text-sm text-muted">({care.length})</span></h2>
          <p className="mt-1 text-xs text-muted">Booked clients: a thank-you with your review link after the event, and a note on their anniversary. Drafted for you; within 2 years of the booking (CASL).</p>
          <ul className="mt-2 divide-y divide-edge text-sm">
            {care.map(({ lead: l, step }) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0"><Link href={`/leads/${l.id}`} className="hover:underline"><span className="text-muted tabular">{l.recordId}</span> {fullName(l)}</Link> <span className="block text-xs text-muted">{step.why}</span></span>
                {can(page.session, "leads:write") && step.purpose && <Link href={`/leads/${l.id}?msg=${step.purpose}#reminder`} className="btn btn-sm">{PURPOSE_LABELS[step.purpose]}</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {unassigned.length > 0 && (
        <section className="card py-3">
          <h2 className="text-xl text-stem">New unassigned leads <span className="text-sm text-muted">({unassigned.length})</span></h2>
          <ul className="mt-2 divide-y divide-edge text-sm">
            {unassigned.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                <Link href={`/leads/${l.id}`} className="hover:underline"><span className="text-muted tabular">{l.recordId}</span> {fullName(l)}</Link>
                <span className="text-xs text-muted">{fmtRelative(l.createdAt, page.now)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Section({ title, tone, rows, now, empty, remindable }: { title: string; tone: "bloom" | "ink" | "muted"; rows: FollowUpRow[]; now: Date; empty: string; remindable: Set<string> }) {
  const color = tone === "bloom" ? "font-semibold text-ink" : tone === "ink" ? "text-ink" : "text-muted";
  return (
    <section className={`card py-3 ${tone === "bloom" && rows.length ? "border-rule" : ""}`}>
      <h2 className={`text-xl ${color}`}>{title} <span className="text-sm text-muted">({rows.length})</span></h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-2 divide-y divide-edge">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <Link href={`/leads/${r.leadId}`} className="font-semibold hover:underline">
                  <span className="font-normal text-muted tabular">{r.recordId}</span> {fullName(r)}
                </Link>
                <div className="text-xs text-muted">
                  {r.note ?? "Follow up"} · event {fmtDate(r.eventDate)}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <StatusPill status={r.status as Status} />
                <span className={`tabular ${tone === "bloom" ? "font-semibold text-warn" : ""}`} title={fmtShortDateTime(r.dueAt)}>
                  {fmtShortDateTime(r.dueAt)} <span className="text-xs text-muted">({fmtRelative(r.dueAt, now)})</span>
                </span>
                {remindable.has(r.leadId) && <Link href={`/leads/${r.leadId}?remind=1#reminder`} className="btn btn-sm" title="Text or email a reminder from the lead">Remind</Link>}
                <DoneButton followUpId={r.id} leadId={r.leadId} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
