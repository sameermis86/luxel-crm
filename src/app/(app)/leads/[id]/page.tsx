import Link from "next/link";
import { ArrowLeft, CalendarClock, UserRound } from "lucide-react";
import { notFound } from "next/navigation";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { getLeadDetail, getTimeline, listUsers, type TimelineFilter } from "@/server/leads/queries";
import { StatusPill } from "@/components/badges";
import { MATCH_REASON_LABELS, type MatchReason } from "@/lib/duplicates";
import { LOST_REASON_LABELS, STATUS_LABELS, allowedTransitions } from "@/lib/status";
import { fmtDate, fmtDateTime, fmtMoney, fmtRelative, fullName, titleCase, toLocalInput } from "@/lib/format";
import { suggestNextFollowUp } from "@/lib/business-hours";
import { QuickActions } from "./quick-actions";
import { Timeline } from "./timeline";
import { EditDetails } from "./edit-details";
import { CompleteFollowUpButton, DismissDuplicateButton, MarkSeen } from "./small-actions";
import { PlannerButton, RestoreLeadButton } from "../planner-actions";
import { EmailOptOutToggle, MessagePanel, SmsOptOutToggle } from "../text-composer";
import { lastReminders, emailRemindersConfigured } from "@/server/email-reminders";
import { MessageSquareText, ClipboardList, CalendarDays, MapPin, ArrowRight, Phone, Mail } from "lucide-react";
import { contactFacts, dateCheck, lastInboundEmail, messageOptions } from "@/server/playbook";
import { nextStep, venueKey, ACTION_LABELS } from "@/lib/playbook";
import { dateInTz } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tl = (["all", "activities", "changes"].includes(sp.tl ?? "") ? sp.tl : "all") as TimelineFilter;
  const data = await withPage(async (tx, p) => {
    const detail = await getLeadDetail(tx, id);
    if (!detail) return { detail: null, timeline: [], users: [], lastText: null, facts: null, inbound: null, check: null };
    const [timeline, users, texts, facts, inbound, check] = await Promise.all([
      getTimeline(tx, id, tl),
      listUsers(tx),
      lastReminders(tx, [id]),
      contactFacts(tx, [id], p.now),
      lastInboundEmail(tx, id),
      detail.lead.eventDate ? dateCheck(tx, detail.lead.eventDate, id, p.settings.playbook.maxEventsPerDay) : Promise.resolve(null),
    ]);
    return { detail, timeline, users, lastText: texts.get(id) ?? null, facts: facts.get(id)!, inbound, check };
  }, "sales:view");
  if (!data.detail) notFound();
  const { detail, timeline, users, lastText, page, facts, inbound, check } = data;
  const { lead, owner, mergedInto, mergedChildren, followUps, duplicates } = detail;
  const readOnly = !!lead.duplicateOfId || !!lead.archivedAt;
  const openFollowUps = followUps.filter((f) => !f.f.doneAt);
  const overdue = lead.nextFollowUpAt && lead.nextFollowUpAt < page.now && !["won", "lost", "unqualified", "not_reachable"].includes(lead.status);
  const suggested = suggestNextFollowUp(lead.status, page.now, page.settings.followUps);
  const isOwner = can(page.session, "settings:manage");
  const today = dateInTz(page.now);
  const step = nextStep(detail.lead, facts!, page.now, today);
  const canWrite = can(page.session, "leads:write") && !(!!detail.lead.duplicateOfId || !!detail.lead.archivedAt);
  const options = messageOptions(detail.lead, facts!, page.settings, page.now, emailRemindersConfigured(), inbound);
  const canMessage = canWrite && options.some((o) => o.canText || o.canEmail);
  const wantPurpose = (sp.msg as typeof step.purpose) ?? step.purpose;
  // the message panel opens on its own when the next step is a message, or when asked (?msg=… / ?remind=1)
  const remindOpen = canMessage && (!!sp.msg || sp.remind === "1" || (!!step.purpose && step.urgency === "now"));
  const vKey = venueKey(detail.lead.venueName);
  const archiveEvent = lead.archivedAt ? [...timeline].sort((a, b) => b.e.seq - a.e.seq).find((t) => t.e.field === "archivedAt" && t.e.newValue)?.e : null;
  const archiveVia = (archiveEvent?.payload as { via?: string; entry?: string } | null) ?? null;
  const archiveWhy = !archiveEvent ? null : archiveVia?.via === "planner" ? `marked as a planner/partner (${archiveVia.entry})` : "import undone";

  return (
    <div className="space-y-6">
      {sp.seen && <MarkSeen id={sp.seen} />}
      {mergedInto && (
        <div className="rounded-xl border border-amber/30 bg-amber-soft px-4 py-3 text-sm">
          This record was merged into{" "}
          <Link className="font-medium underline" href={`/leads/${mergedInto.id}`}>{mergedInto.recordId}</Link>. It is read-only and kept so old links still work.
        </div>
      )}
      {lead.archivedAt && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge bg-paper-2/60 px-4 py-3 text-sm text-muted">
          <span>Archived {fmtDateTime(lead.archivedAt)}{archiveWhy ? ` (${archiveWhy})` : ""}. Read-only.</span>
          {isOwner && !lead.duplicateOfId && <RestoreLeadButton leadId={lead.id} />}
        </div>
      )}
      {duplicates.length > 0 && !readOnly && (
        <div className="rounded-xl border border-amber/30 bg-amber-soft/70 px-4 py-3 text-sm">
          <p className="font-medium text-amber">Possible duplicate{duplicates.length > 1 ? "s" : ""}</p>
          <ul className="mt-1 space-y-1">
            {duplicates.map(({ d, other }) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/leads/${other.id}`} className="underline">{other.recordId} {fullName(other)}</Link>
                <span className="text-muted">{titleCase(other.eventType)} · {fmtDate(other.eventDate)} · {d.matchReasons.map((r) => MATCH_REASON_LABELS[r as MatchReason]).join(", ")}</span>
                <span className={`chip ${d.confidence === "high" ? "border-bloom/40 text-bloom" : "border-amber/40 text-amber"}`}>{d.confidence}</span>
                {can(page.session, "leads:merge") && <Link className="btn btn-sm" href={`/leads/merge?a=${lead.id}&b=${other.id}`}>Merge…</Link>}
                <DismissDuplicateButton candidateId={d.id} leadId={lead.id} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Header */}
      <header className="pb-2">
        <Link href="/leads" className="inline-flex items-center gap-1 text-sm text-muted transition-colors hover:text-ink"><ArrowLeft size={14} /> Leads</Link>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-xs text-muted">{lead.recordId}</p>
            <h1 className="mt-1 text-[30px] sm:text-[36px]">
              {fullName(lead)}
              {lead.partnerName && <span className="text-muted"> &amp; {lead.partnerName}</span>}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <StatusPill status={lead.status} />
              <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-edge bg-card px-2.5 text-xs">
                <UserRound size={12} className="text-muted" />{owner ? owner.name : <span className="text-bloom-strong">Unassigned</span>}
              </span>
              <span className={`inline-flex h-[22px] items-center gap-1.5 rounded-full border px-2.5 text-xs ${overdue ? "border-bloom/30 bg-bloom-soft font-medium text-bloom-strong" : "border-edge bg-card"}`}>
                <CalendarClock size={12} className={overdue ? "" : "text-muted"} />
                {lead.nextFollowUpAt ? `Follow up ${fmtRelative(lead.nextFollowUpAt, page.now)} · ${fmtDateTime(lead.nextFollowUpAt)}` : "No follow-up set"}
              </span>
            </div>
            <Glance lead={lead} today={today} canEmail={!lead.emailOptOutAt} />
            {lead.status === "lost" && lead.lostReason && <p className="mt-1 text-sm text-muted">Lost: {LOST_REASON_LABELS[lead.lostReason]}{lead.lostReasonDetail ? `: ${lead.lostReasonDetail}` : ""}</p>}
            {lead.status === "unqualified" && lead.unqualifiedReason && <p className="mt-1 text-sm text-muted">Unqualified: {lead.unqualifiedReason}</p>}
          </div>
          <div className="hidden flex-wrap items-center gap-2 sm:flex">
            {canMessage && (
              <a href={`/leads/${lead.id}?remind=1#reminder`} className="btn"><MessageSquareText size={15} strokeWidth={1.75} aria-hidden /> Message</a>
            )}
            {!readOnly && <Link href={`/leads/${lead.id}/prep`} className="btn"><ClipboardList size={15} strokeWidth={1.75} aria-hidden /> Prep sheet</Link>}
            {isOwner && !readOnly && lead.email && <PlannerButton leadId={lead.id} email={lead.email} />}
          </div>
        </div>
        {!readOnly && step.urgency !== "none" && (
          <div className={`mt-4 flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${step.urgency === "now" ? "border-bloom/30 bg-bloom-soft/60" : "border-edge bg-card"}`}>
            <div className="min-w-0">
              <p className="eyebrow">Next step</p>
              <p className="mt-0.5 font-medium">{step.title}</p>
              <p className="text-muted">{step.why}</p>
            </div>
            {step.href === "prep" ? (
              <Link href={`/leads/${lead.id}/prep`} className="btn btn-sm">Open prep sheet <ArrowRight size={13} aria-hidden /></Link>
            ) : step.purpose && canMessage && options.some((o) => o.purpose === step.purpose && (o.canText || o.canEmail)) ? (
              <a href={`/leads/${lead.id}?msg=${step.purpose}#reminder`} className="btn-primary btn-sm">{ACTION_LABELS[step.purpose]} <ArrowRight size={13} aria-hidden /></a>
            ) : null}
          </div>
        )}
        {!readOnly && (
          <div className="mt-3 flex flex-wrap gap-2 sm:hidden">
            <Link href={`/leads/${lead.id}/prep`} className="btn btn-sm"><ClipboardList size={14} strokeWidth={1.75} aria-hidden /> Prep sheet</Link>
            {isOwner && lead.email && <PlannerButton leadId={lead.id} email={lead.email} />}
          </div>
        )}
        {!readOnly && (
          <QuickActions
            leadId={lead.id}
            status={lead.status}
            allowed={allowedTransitions(lead.status, can(page.session, "settings:manage")).map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
            users={users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }))}
            ownerId={lead.ownerId}
            suggestedFollowUp={toLocalInput(suggested)}
            quoteValue={lead.quoteValue}
          />
        )}
        {!readOnly && (lead.phoneE164 || lead.email) && (
          <details id="reminder" open={remindOpen} className="card mt-4 max-w-2xl scroll-mt-20 p-4 [&[open]>summary]:mb-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2 text-sm font-medium"><MessageSquareText size={15} strokeWidth={1.75} className="text-muted" aria-hidden /> Message</span>
              <span className="text-xs text-muted">{lastText ? `Last sent ${fmtRelative(lastText, page.now)}` : "Nothing sent yet"}</span>
            </summary>
            {canWrite ? (
              <MessagePanel
                key={wantPurpose ?? "none"}
                options={options}
                initial={wantPurpose}
                textLead={lead.phoneE164 ? { id: lead.id, firstName: lead.firstName, phoneE164: lead.phoneE164, status: lead.status, eventType: lead.eventType, eventDate: lead.eventDate, venueName: lead.venueName } : null}
                emailLead={lead.emailNormalized ? { id: lead.id, email: lead.emailNormalized, firstName: lead.firstName, eventType: lead.eventType, eventDate: lead.eventDate, venueName: lead.venueName } : null}
                senderName={page.settings.sms.senderName}
                signature={page.settings.emailReminders.signature}
                reviewUrl={page.settings.playbook.reviewUrl}
                inReplyTo={inbound?.messageId ?? null}
              />
            ) : (
              <p className="text-sm text-muted">You can view this lead but not message it.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 border-t border-edge pt-3">
              {lead.phoneE164 && <SmsOptOutToggle leadId={lead.id} optedOut={!!lead.smsOptOutAt} />}
              {lead.email && <EmailOptOutToggle leadId={lead.id} optedOut={!!lead.emailOptOutAt} />}
            </div>
          </details>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Timeline */}
        <section className="card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[19px]">Timeline</h2>
            <nav className="seg" aria-label="Timeline filter">
              {(["all", "activities", "changes"] as const).map((k) => (
                <Link key={k} href={`/leads/${lead.id}?tl=${k}`} aria-current={tl === k ? "page" : undefined} className="seg-item text-[13px]">
                  {k === "all" ? "All" : k === "activities" ? "Activities" : "Field changes"}
                </Link>
              ))}
            </nav>
          </div>
          {mergedChildren.length > 0 && (
            <p className="mb-3 text-xs text-muted">Includes history from merged record{mergedChildren.length > 1 ? "s" : ""} {mergedChildren.map((c) => c.recordId).join(", ")}.</p>
          )}
          <Timeline
            leadRecordId={lead.recordId}
            showSystem={tl === "changes"}
            users={Object.fromEntries(users.map((u) => [u.id, u.name]))}
            events={timeline.map(({ e, actorName, recordId }) => ({
              id: e.id, at: e.at.toISOString(), type: e.type, field: e.field, oldValue: e.oldValue, newValue: e.newValue,
              payload: e.payload as any, actorName, actorKind: e.actorKind, recordId,
            }))}
          />
        </section>

        {/* Sidebar */}
        <aside className="space-y-4">
          {check && <DateCheckCard c={check} status={lead.status} />}
          {vKey && (
            <Link href={`/venues/${encodeURIComponent(vKey)}`} className="card flex items-center justify-between gap-2 p-4 text-sm hover:border-edge-strong">
              <span className="flex min-w-0 items-center gap-2"><MapPin size={15} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden /><span className="truncate">{lead.venueName}</span></span>
              <span className="shrink-0 text-xs text-muted">Venue history <ArrowRight size={12} className="inline" aria-hidden /></span>
            </Link>
          )}

          <EditDetails
            readOnly={readOnly}
            lead={{
              id: lead.id, firstName: lead.firstName, lastName: lead.lastName, partnerName: lead.partnerName, email: lead.email, phone: lead.phone,
              eventType: lead.eventType, eventDate: lead.eventDate, venueName: lead.venueName, venueCity: lead.venueCity, guestCount: lead.guestCount,
              budgetMin: lead.budgetMin, budgetMax: lead.budgetMax, estimateTotal: lead.estimateTotal, tierInterest: lead.tierInterest,
              services: lead.servicesRequested.join(", "), message: lead.message, quoteValue: lead.quoteValue,
              source: lead.source, sourceDetail: lead.sourceDetail,
            }}
          />

          <section className="card p-4 text-sm">
            <h2 className="mb-3 text-[17px]">Source</h2>
            <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1">
              <dt className="text-muted">Origin</dt><dd>{titleCase(lead.source)}</dd>
              <dt className="text-muted">Channel</dt><dd>{titleCase(lead.captureChannel)}</dd>
              {lead.sourceDetail && <><dt className="text-muted">Detail</dt><dd>{lead.sourceDetail}</dd></>}
              {(["utmSource", "utmMedium", "utmContent", "utmTerm"] as const).map((k) =>
                lead[k] ? <Row key={k} k={k.replace("utm", "utm_").toLowerCase()} v={lead[k]} /> : null,
              )}
              {lead.landingPage && <Row k="landing page" v={lead.landingPage} />}
              {lead.referrerUrl && <Row k="referrer" v={lead.referrerUrl} />}
            </dl>
          </section>

          <section className="card p-4 text-sm">
            <h2 className="mb-3 text-[17px]">Quote</h2>
            <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 tabular">
              <dt className="text-muted">Quote sent</dt><dd>{lead.proposalSentAt ? fmtDateTime(lead.proposalSentAt) : "not yet"}</dd>
              <dt className="text-muted">Quote value</dt><dd>{fmtMoney(lead.quoteValue)}</dd>
              {lead.wonAt && <><dt className="text-muted">Won</dt><dd>{fmtDateTime(lead.wonAt)}</dd></>}
            </dl>
          </section>

          <section className="card p-4 text-sm">
            <h2 className="mb-3 text-[17px]">Follow-ups</h2>
            {followUps.length === 0 && <p className="text-muted">None yet.</p>}
            <ul className="space-y-2">
              {followUps.slice(-8).map(({ f, ownerName }) => (
                <li key={f.id} className={`flex items-start justify-between gap-2 ${f.doneAt ? "text-muted line-through" : ""}`}>
                  <div>
                    <div className={!f.doneAt && f.dueAt < page.now ? "font-medium text-bloom" : ""}>{fmtDateTime(f.dueAt)}</div>
                    <div className="text-xs text-muted">{f.note ?? ""}{ownerName ? ` · ${ownerName}` : ""}</div>
                  </div>
                  {!f.doneAt && !readOnly && <CompleteFollowUpButton followUpId={f.id} leadId={lead.id} />}
                </li>
              ))}
            </ul>
            {openFollowUps.length === 0 && !readOnly && !["won", "lost", "unqualified", "not_reachable"].includes(lead.status) && (
              <p className="mt-2 text-xs text-bloom">No follow-up set: this lead counts as awaiting follow-up.</p>
            )}
          </section>

          <section className="card p-4 text-xs text-muted">
            Created {fmtDateTime(lead.createdAt)} · Updated {fmtDateTime(lead.updatedAt)}
            {lead.lastContactedAt && <> · Last contacted {fmtDateTime(lead.lastContactedAt)}</>}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-muted">{k}</dt>
      <dd className="truncate" title={v}>{v}</dd>
    </>
  );
}

function DateCheckCard({ c, status }: { c: NonNullable<Awaited<ReturnType<typeof dateCheck>>>; status: string }) {
  const booked = c.sameDay.filter((x) => x.kind === "booked");
  const quotes = c.sameDay.filter((x) => x.kind === "quote");
  const fmt = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <section className={`card p-4 text-sm ${c.busy && status !== "won" ? "border-amber/40" : ""}`}>
      <h2 className="mb-2 flex items-center gap-2 text-[17px]"><CalendarDays size={16} strokeWidth={1.75} className="text-muted" aria-hidden /> {fmt(c.date)}</h2>
      {c.busy && status !== "won" ? (
        <p className="rounded-[var(--radius-control)] bg-amber-soft px-2.5 py-1.5 text-amber">Busy day: {booked.length} event{booked.length === 1 ? "" : "s"} already booked (limit {c.max}). Check the team and stock before quoting.</p>
      ) : (
        <p className="text-muted">{booked.length ? `${booked.length} other event${booked.length === 1 ? "" : "s"} booked that day.` : "Nothing else booked that day."}{quotes.length ? ` ${quotes.length} other open quote${quotes.length === 1 ? "" : "s"}.` : ""}</p>
      )}
      {c.sameDay.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {c.sameDay.slice(0, 6).map((x, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span className="truncate">{x.leadId ? <Link href={`/leads/${x.leadId}`} className="hover:underline">{x.label}</Link> : x.label}{x.venue ? <span className="text-muted"> · {x.venue}</span> : null}</span>
              <span className={x.kind === "booked" ? "text-stem-strong" : "text-muted"}>{x.kind === "booked" ? "Booked" : "Quote"}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 grid grid-cols-3 gap-1 text-center text-[11px]">
        {c.weekend.map((d) => (
          <div key={d.date} className={`rounded-md px-1 py-1 ${d.date === c.date ? "bg-card-2 font-medium" : ""}`}>
            <div className="text-muted">{fmt(d.date).split(",")[0]}</div>
            <div className="tabular">{d.booked} booked{d.quotes ? ` · ${d.quotes} quoted` : ""}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The facts you need before acting, under the name: event and countdown, venue, guests, value; call or email in one tap. */
function Glance({ lead, today, canEmail }: { lead: { eventType: string | null; eventDate: string | null; venueName: string | null; venueCity: string | null; guestCount: number | null; quoteValue: number | null; estimateTotal: number | null; phoneE164: string | null; email: string | null }; today: string; canEmail: boolean }) {
  const daysTo = lead.eventDate ? Math.round((Date.parse(lead.eventDate) - Date.parse(today)) / 86_400_000) : null;
  const when = daysTo == null ? null : daysTo === 0 ? "today" : daysTo > 0 ? (daysTo < 60 ? `in ${daysTo} days` : `in ${Math.round(daysTo / 30)} months`) : "passed";
  const value = lead.quoteValue ?? lead.estimateTotal;
  const bits = [
    lead.eventType || lead.eventDate ? `${lead.eventType ? titleCase(lead.eventType) : "Event"}${lead.eventDate ? ` · ${fmtDate(lead.eventDate)}${when ? ` (${when})` : ""}` : ""}` : null,
    lead.venueName ? `${lead.venueName}${lead.venueCity ? `, ${lead.venueCity}` : ""}` : null,
    lead.guestCount ? `${lead.guestCount} guests` : null,
    value ? `${lead.quoteValue ? "Quote" : "Estimate"} ${value.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 })}` : null,
  ].filter(Boolean);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {bits.length > 0 && <p className="text-ink/80">{bits.join(" · ")}</p>}
      <span className="flex gap-2">
        {lead.phoneE164 && <a href={`tel:${lead.phoneE164}`} className="btn btn-sm"><Phone size={14} strokeWidth={1.75} aria-hidden /> Call</a>}
        {lead.email && canEmail && <a href={`mailto:${lead.email}`} className="btn btn-sm"><Mail size={14} strokeWidth={1.75} aria-hidden /> Email</a>}
      </span>
    </div>
  );
}
