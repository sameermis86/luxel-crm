import { ArrowLeft } from "lucide-react";
import Link from "next/link";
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
import { contactFacts, dateCheck, lastInboundEmail, messageOptions } from "@/server/playbook";
import { nextStep, venueKey, ACTION_LABELS } from "@/lib/playbook";
import { dateInTz } from "@/lib/dates";
import { copilot } from "@/lib/copilot";
import { CopilotDrawer } from "@/components/copilot-drawer";
import { checklistsFor } from "@/server/checklist";
import { lastWonEvent } from "@/server/won";
import { wonReason } from "@/lib/won";

export const dynamic = "force-dynamic";

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tl = (["all", "activities", "changes"].includes(sp.tl ?? "") ? sp.tl : "all") as TimelineFilter;
  const data = await withPage(async (tx, p) => {
    const detail = await getLeadDetail(tx, id);
    if (!detail) return { detail: null, timeline: [], users: [], lastText: null, facts: null, inbound: null, check: null, checklist: null, whyWon: null };
    const [timeline, users, texts, facts, inbound, check, checklists, wonEv] = await Promise.all([
      getTimeline(tx, id, tl),
      listUsers(tx),
      lastReminders(tx, [id]),
      contactFacts(tx, [id], p.now),
      lastInboundEmail(tx, id),
      detail.lead.eventDate ? dateCheck(tx, detail.lead.eventDate, id, p.settings.playbook.maxEventsPerDay) : Promise.resolve(null),
      checklistsFor(tx, p.settings.playbook.stageChecklist, [{ id, status: detail.lead.status }]),
      detail.lead.status === "won" ? lastWonEvent(tx, id) : Promise.resolve(null),
    ]);
    const whyWon = detail.lead.status === "won" ? wonReason(wonEv, detail.lead) : null;
    return { detail, timeline, users, lastText: texts.get(id) ?? null, facts: facts.get(id)!, inbound, check, checklist: checklists.get(id) ?? null, whyWon };
  }, "sales:view");
  if (!data.detail) notFound();
  const { detail, timeline, users, lastText, page, facts, inbound, check, checklist, whyWon } = data;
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
  const cp = readOnly ? null : copilot(lead, facts!, step, check ? { busy: check.busy, booked: check.sameDay.filter((i) => i.kind === "booked").length } : null, page.now, {
    staleContactDays: page.settings.followUps.staleContactDays,
    suggestedFollowUp: suggested,
  });
  const archiveEvent = lead.archivedAt ? [...timeline].sort((a, b) => b.e.seq - a.e.seq).find((t) => t.e.field === "archivedAt" && t.e.newValue)?.e : null;
  const archiveVia = (archiveEvent?.payload as { via?: string; entry?: string } | null) ?? null;
  const archiveWhy = !archiveEvent ? null : archiveVia?.via === "planner" ? `marked as a planner/partner (${archiveVia.entry})` : "import undone";

  return (
    <div className="space-y-6">
      {sp.seen && <MarkSeen id={sp.seen} />}
      {mergedInto && (
        <div className="border-l-2 border-ink bg-surface-2 px-4 py-3 text-sm">
          This record was merged into{" "}
          <Link className="font-semibold underline" href={`/leads/${mergedInto.id}`}>{mergedInto.recordId}</Link>. It is read-only and kept so old links still work.
        </div>
      )}
      {lead.archivedAt && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-ink bg-surface-2 px-4 py-3 text-sm text-muted">
          <span>Archived {fmtDateTime(lead.archivedAt)}{archiveWhy ? ` (${archiveWhy})` : ""}. Read-only.</span>
          {isOwner && !lead.duplicateOfId && <RestoreLeadButton leadId={lead.id} />}
        </div>
      )}
      {duplicates.length > 0 && !readOnly && (
        <div className="border-l-2 border-ink bg-surface-2 px-4 py-3 text-sm">
          <p className="font-semibold">Possible duplicate{duplicates.length > 1 ? "s" : ""}</p>
          <ul className="mt-1 space-y-1">
            {duplicates.map(({ d, other }) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/leads/${other.id}`} className="underline">{other.recordId} {fullName(other)}</Link>
                <span className="text-muted">{titleCase(other.eventType)} · {fmtDate(other.eventDate)} · {d.matchReasons.map((r) => MATCH_REASON_LABELS[r as MatchReason]).join(", ")}</span>
                <span className={`text-xs ${d.confidence === "high" ? "font-semibold" : "text-muted"}`}>{d.confidence} match</span>
                {can(page.session, "leads:merge") && <Link className="btn btn-sm" href={`/leads/merge?a=${lead.id}&b=${other.id}`}>Merge…</Link>}
                <DismissDuplicateButton candidateId={d.id} leadId={lead.id} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Header: who, where they stand, and the three things you need before acting */}
      <header>
        <Link href="/leads" className="inline-flex min-h-11 items-center gap-1 text-[13px] text-muted hover:text-ink sm:min-h-0"><ArrowLeft size={14} aria-hidden /> Leads</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[length:var(--text-page)] sm:text-[24px]">
              {fullName(lead)}
              {lead.partnerName && <span className="font-normal text-muted"> &amp; {lead.partnerName}</span>}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              <span className="font-mono text-xs text-muted">{lead.recordId}</span>
              <StatusPill status={lead.status} />
              {whyWon && <span className="text-muted" title="Why this lead is Won">{whyWon}</span>}
              <span className="text-muted">Owner <span className={owner ? "text-ink" : "font-semibold text-ink"}>{owner ? owner.name : "nobody yet"}</span></span>
              <span className={overdue ? "font-semibold text-warn" : "text-muted"}>
                {lead.nextFollowUpAt ? `${overdue ? "Follow-up overdue" : "Follow up"} ${fmtRelative(lead.nextFollowUpAt, page.now)}` : "No follow-up set"}
              </span>
            </p>
            {lead.status === "lost" && lead.lostReason && <p className="mt-1 text-[13px] text-muted">Lost: {LOST_REASON_LABELS[lead.lostReason]}{lead.lostReasonDetail ? `: ${lead.lostReasonDetail}` : ""}</p>}
            {lead.status === "unqualified" && lead.unqualifiedReason && <p className="mt-1 text-[13px] text-muted">Unqualified: {lead.unqualifiedReason}</p>}
          </div>
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-1">
              {cp && <CopilotDrawer leadId={lead.id} data={cp} canWrite={canWrite} checklist={checklist} />}
              <Link href={`/leads/${lead.id}/client`} className="btn-ghost">Client 360</Link>
              <Link href={`/leads/${lead.id}/prep`} className="btn-ghost max-sm:hidden">Prep sheet</Link>
              {isOwner && lead.email && <span className="max-sm:hidden"><PlannerButton leadId={lead.id} email={lead.email} /></span>}
            </div>
          )}
        </div>

        <div className="mt-4 grid border-y border-rule lg:grid-cols-[1fr_1fr_minmax(0,1.25fr)] lg:divide-x lg:divide-rule">
          {/* next step first on phones */}
          {!readOnly && step.urgency !== "none" ? (
            <section aria-labelledby="h-next" className="border-b border-rule py-3 max-lg:order-first lg:order-last lg:border-b-0 lg:pl-5">
              <h2 id="h-next" className="text-[13px] font-semibold text-muted">Next step</h2>
              <p className={`mt-0.5 font-display text-[22px] leading-tight ${step.urgency === "now" ? "text-ink" : ""}`} title={step.why}>{step.title}</p>
              <div className="mt-2.5 max-sm:hidden">
                {step.href === "prep" ? (
                  <Link href={`/leads/${lead.id}/prep`} className="btn">Open prep sheet</Link>
                ) : step.purpose && canMessage && options.some((o) => o.purpose === step.purpose && (o.canText || o.canEmail)) ? (
                  <a href={`/leads/${lead.id}?msg=${step.purpose}#reminder`} className="btn-primary">{ACTION_LABELS[step.purpose]}</a>
                ) : null}
              </div>
            </section>
          ) : (
            <section className="border-b border-rule py-3 text-[13px] text-muted max-lg:order-first lg:order-last lg:border-b-0 lg:pl-5">{step.title}. {step.why}</section>
          )}
          <EventFacts lead={lead} today={today} check={check} venueHref={vKey ? `/venues/${encodeURIComponent(vKey)}` : null} />
          <section aria-labelledby="h-contact" className="py-3 lg:px-5">
            <h2 id="h-contact" className="text-[13px] font-semibold text-muted">Contact</h2>
            <dl className="mt-1 space-y-0.5 text-[13px]">
              <div className="flex gap-2"><dt className="sr-only">Phone</dt><dd className="tabular">{lead.phone ? <a href={`tel:${lead.phoneE164 ?? lead.phone}`} className="hover:text-accent hover:underline">{lead.phone}</a> : <span className="text-muted">No phone</span>}{lead.smsOptOutAt && <span className="ml-2 text-muted">· no texts (opted out)</span>}</dd></div>
              <div className="flex gap-2"><dt className="sr-only">Email</dt><dd className="min-w-0 truncate">{lead.email ? <a href={`mailto:${lead.email}`} className="hover:text-accent hover:underline">{lead.email}</a> : <span className="text-muted">No email</span>}{lead.emailOptOutAt && <span className="ml-2 text-muted">· unsubscribed</span>}</dd></div>
              <div className="text-muted">{lead.lastContactedAt ? `Last contact ${fmtRelative(lead.lastContactedAt, page.now)}` : "Never contacted"}</div>
            </dl>
            <div className="mt-1.5 flex flex-wrap gap-1 max-sm:hidden">
              {lead.phoneE164 && <a href={`tel:${lead.phoneE164}`} className="link-action -ml-2">Call</a>}
              {canMessage && <a href={`/leads/${lead.id}?remind=1#reminder`} className="link-action">Message</a>}
            </div>
          </section>
        </div>

        {/* phones: thumb bar with the actions you take from here */}
        {!readOnly && (
          <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-rule bg-surface px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:hidden print:hidden">
            {lead.phoneE164 && <a href={`tel:${lead.phoneE164}`} className="btn flex-1">Call</a>}
            {canMessage && <a href={`/leads/${lead.id}?remind=1#reminder`} className="btn flex-1">Message</a>}
            {step.href === "prep" ? <Link href={`/leads/${lead.id}/prep`} className="btn-primary flex-[1.4]">Prep sheet</Link>
              : step.purpose && canMessage && options.some((o) => o.purpose === step.purpose && (o.canText || o.canEmail)) ? <a href={`/leads/${lead.id}?msg=${step.purpose}#reminder`} className="btn-primary flex-[1.4]">{ACTION_LABELS[step.purpose].replace(/^Draft /, "Draft ")}</a>
              : <Link href={`/leads/${lead.id}/prep`} className="btn flex-1">Prep sheet</Link>}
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
          <details id="reminder" open={remindOpen} className="mt-4 max-w-2xl scroll-mt-20 border-t border-rule pt-1 [&[open]>summary]:mb-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
              <span className="text-[length:var(--text-section)] font-semibold">Message</span>
              <span className="text-[13px] text-muted">{lastText ? `Last sent ${fmtRelative(lastText, page.now)}` : "Nothing sent yet"}</span>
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
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 border-t border-rule pt-3">
              {lead.phoneE164 && <SmsOptOutToggle leadId={lead.id} optedOut={!!lead.smsOptOutAt} />}
              {lead.email && <EmailOptOutToggle leadId={lead.id} optedOut={!!lead.emailOptOutAt} />}
            </div>
          </details>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Timeline */}
        <section className="border-t border-rule pt-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--text-section)]">Activity</h2>
            <nav className="seg" aria-label="Timeline filter">
              {(["all", "activities", "changes"] as const).map((k) => (
                <Link key={k} href={`/leads/${lead.id}?tl=${k}`} aria-current={tl === k ? "page" : undefined} className="seg-item text-[13px]">
                  {k === "all" ? "All" : k === "activities" ? "Calls, emails, notes" : "Field changes"}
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
        <aside className="space-y-6">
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

          <section className="card pt-3 text-[13px]">
            <h2 className="mb-2 text-[length:var(--text-section)]">Source</h2>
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

          <section className="card pt-3 text-[13px]">
            <h2 className="mb-2 text-[length:var(--text-section)]">Quote</h2>
            <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 tabular">
              <dt className="text-muted">Quote sent</dt><dd>{lead.proposalSentAt ? fmtDateTime(lead.proposalSentAt) : "not yet"}</dd>
              <dt className="text-muted">Quote value</dt><dd>{fmtMoney(lead.quoteValue)}</dd>
              {lead.wonAt && <><dt className="text-muted">Won</dt><dd>{fmtDateTime(lead.wonAt)}</dd></>}
            </dl>
          </section>

          <section className="card pt-3 text-[13px]">
            <h2 className="mb-2 text-[length:var(--text-section)]">Follow-ups</h2>
            {followUps.length === 0 && <p className="text-muted">None yet.</p>}
            <ul className="space-y-2">
              {followUps.slice(-8).map(({ f, ownerName }) => (
                <li key={f.id} className={`flex items-start justify-between gap-2 ${f.doneAt ? "text-muted line-through" : ""}`}>
                  <div>
                    <div className={`tabular ${!f.doneAt && f.dueAt < page.now ? "font-semibold text-warn" : ""}`}>{fmtDateTime(f.dueAt)}</div>
                    <div className="text-xs text-muted">{f.note ?? ""}{ownerName ? ` · ${ownerName}` : ""}</div>
                  </div>
                  {!f.doneAt && !readOnly && <CompleteFollowUpButton followUpId={f.id} leadId={lead.id} />}
                </li>
              ))}
            </ul>
            {openFollowUps.length === 0 && !readOnly && !["won", "lost", "unqualified", "not_reachable"].includes(lead.status) && (
              <p className="mt-2 text-xs font-semibold">No follow-up set: this lead counts as awaiting follow-up.</p>
            )}
          </section>

          <section className="card pt-3 text-xs text-muted">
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

/** Event facts: the date carries the weight, with how full that date and weekend are. */
function EventFacts({ lead, today, check, venueHref }: {
  lead: { eventType: string | null; eventDate: string | null; venueName: string | null; venueCity: string | null; guestCount: number | null; quoteValue: number | null; estimateTotal: number | null; budgetMin: number | null; budgetMax: number | null; status: string };
  today: string;
  check: Awaited<ReturnType<typeof dateCheck>> | null;
  venueHref: string | null;
}) {
  const daysTo = lead.eventDate ? Math.round((Date.parse(lead.eventDate) - Date.parse(today)) / 86_400_000) : null;
  const when = daysTo == null ? null : daysTo === 0 ? "today" : daysTo > 0 ? (daysTo < 60 ? `in ${daysTo} days` : `in ${Math.round(daysTo / 30)} months`) : "passed";
  const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
  const value = lead.quoteValue ? `${cad(lead.quoteValue)} quote` : lead.estimateTotal ? `${cad(lead.estimateTotal)} estimate` : lead.budgetMin || lead.budgetMax ? `${[lead.budgetMin, lead.budgetMax].filter(Boolean).map((n) => cad(n!)).join("–")} budget` : null;
  const booked = check?.sameDay.filter((x) => x.kind === "booked").length ?? 0;
  const quotes = check?.sameDay.filter((x) => x.kind === "quote").length ?? 0;
  const wd = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" });
  return (
    <section aria-labelledby="h-event" className="border-b border-rule py-3 lg:border-b-0 lg:pr-5">
      <h2 id="h-event" className="text-[13px] font-semibold text-muted">{lead.eventType ? titleCase(lead.eventType) : "Event"}</h2>
      {lead.eventDate ? (
        <p className="mt-0.5 tabular"><span className="figure text-[26px] leading-tight">{new Date(lead.eventDate + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</span> <span className="text-[13px] text-muted">{when}</span></p>
      ) : <p className="mt-0.5 text-[15px] text-muted">No date yet</p>}
      <p className="mt-1 text-[13px] max-sm:flex max-sm:min-h-11 max-sm:items-center">
        {lead.venueName ? (venueHref ? <Link href={venueHref} className="hover:text-accent hover:underline max-sm:inline-block max-sm:py-3" title="Venue history">{lead.venueName}</Link> : lead.venueName) : <span className="text-muted">Venue not set</span>}
        {lead.venueCity && <span className="text-muted">, {lead.venueCity}</span>}
      </p>
      <p className="text-[13px] tabular">
        {lead.guestCount ? `${lead.guestCount} guests` : <span className="text-muted">Guests unknown</span>}
        <span className="text-muted"> · </span>
        {value ?? <span className="text-muted">No budget given</span>}
      </p>
      {check && (
        <p className={`mt-1.5 text-[13px] ${check.busy && lead.status !== "won" ? "font-semibold" : "text-muted"}`}>
          {check.busy && lead.status !== "won" ? `Date full: ${booked} booked (limit ${check.max}). Check team and stock before quoting.` : booked || quotes ? `That day: ${[booked && `${booked} other booked`, quotes && `${quotes} other quoted`].filter(Boolean).join(", ")}.` : "Nothing else booked that day."}
          <span className="block font-normal text-muted tabular">{check.weekend.filter((d) => d.date !== check.date).map((d) => `${wd(d.date)} ${d.booked} booked${d.quotes ? `, ${d.quotes} quoted` : ""}`).join(" · ")}</span>
        </p>
      )}
    </section>
  );
}
