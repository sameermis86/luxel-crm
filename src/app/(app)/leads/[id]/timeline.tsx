import { fmtDateTime, fmtMoney, human } from "@/lib/format";
import { STATUS_LABELS } from "@/lib/status";
import type { Status } from "@/db/schema";

export interface TimelineEvent {
  id: string;
  at: string;
  type: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  payload: any;
  actorName: string | null;
  actorKind: string;
  recordId: string;
}

const FIELD_LABELS: Record<string, string> = {
  firstName: "First name", lastName: "Last name", partnerName: "Partner", email: "Email", phone: "Phone", emailNormalized: "Email (normalized)",
  phoneE164: "Phone (E.164)", eventType: "Event type", eventDate: "Event date", venueName: "Venue", venueCity: "Venue city", guestCount: "Guests",
  budgetMin: "Budget min", budgetMax: "Budget max", estimateTotal: "Quote Builder estimate", servicesRequested: "Services", tierInterest: "Tier",
  message: "Message", source: "Source", captureChannel: "Channel", sourceDetail: "Source detail", campaignId: "Campaign", status: "Status",
  lostReason: "Lost reason", lostReasonDetail: "Lost detail", unqualifiedReason: "Unqualified reason",
  goodshuffleStatus: "Goodshuffle stage", goodshuffleProject: "Goodshuffle project", ownerId: "Owner", nextFollowUpAt: "Next follow-up",
  lastContactedAt: "Last contacted", firstReplyAt: "First reply", quoteValue: "Quote", contractValue: "Contract value", collectedAmount: "Collected",
  contactedAt: "Contacted at", consultScheduledAt: "Consult scheduled at", consultHeldAt: "Consult held at", proposalSentAt: "Proposal sent at",
  wonAt: "Won at", lostAt: "Lost at", furthestStage: "Furthest stage", duplicateOfId: "Merged into", returningInquiry: "Repeat submission",
  archivedAt: "Archived", utmSource: "utm_source", utmMedium: "utm_medium", utmCampaign: "utm_campaign", utmContent: "utm_content", utmTerm: "utm_term",
};
const MONEY = new Set(["budgetMin", "budgetMax", "estimateTotal", "quoteValue", "contractValue", "collectedAmount"]);
const DATETIME = new Set(["nextFollowUpAt", "lastContactedAt", "firstReplyAt", "contactedAt", "consultScheduledAt", "consultHeldAt", "proposalSentAt", "wonAt", "lostAt", "archivedAt"]);
const SYSTEM_DETAIL = new Set(["emailNormalized", "phoneE164", "furthestStage", "contactedAt", "consultScheduledAt", "consultHeldAt", "proposalSentAt", "wonAt", "lostAt"]);

export function fmtVal(field: string | null, v: string | null, users: Record<string, string>) {
  if (v === null || v === "") return <span className="text-muted">empty</span>;
  if (!field) return v;
  if (MONEY.has(field)) return fmtMoney(Number(v));
  if (DATETIME.has(field)) return fmtDateTime(v);
  if (field === "status") return STATUS_LABELS[v as Status] ?? v;
  if (field === "ownerId") return users[v] ?? "someone";
  if (field === "servicesRequested") {
    try { return (JSON.parse(v) as string[]).join(", ") || "none"; } catch { return v; }
  }
  if (["eventType", "source", "captureChannel", "goodshuffleStatus", "tierInterest", "lostReason"].includes(field)) return human(v);
  return v.length > 140 ? v.slice(0, 140) + "…" : v;
}

const ICON: Record<string, string> = {
  created: "✦", imported: "⇣", call_logged: "☏", email_logged: "✉", meeting_logged: "◷", text_logged: "✆", note_added: "✎", follow_up_set: "⏲", follow_up_done: "✓",
  status_changed: "→", checklist_ticked: "☑", assigned: "◉", scored: "#", qualified: "◆", field_changed: "·", merged: "⇄", converted: "★", returning_inquiry: "↺", archived: "▢",
};

export function describeEvent(e: TimelineEvent, users: Record<string, string>) {
  const p = e.payload ?? {};
  switch (e.type) {
    case "created": return `Lead created${p.mode === "webhook" ? ` from the ${p.form === "quote_builder" ? "Quote Builder" : "Contact Us form"}` : p.mode === "manual" ? " manually" : ""}`;
    case "imported": {
      const sub = String(p.submissionId ?? "");
      if (sub.startsWith("setmore:") || p.raw?.form === "setmore") return `Created from Setmore bookings${p.raw?.appointmentIds?.length ? ` (${p.raw.appointmentIds.length})` : ""}`;
      if (sub.startsWith("goodshuffle:")) return "Created from Goodshuffle Pro";
      return "Imported from CSV";
    }
    case "call_logged": return `Call ${p.direction === "inbound" ? "received" : "made"}${p.outcome ? ` · ${p.outcome}` : ""}`;
    case "email_logged": return `Email ${p.direction === "inbound" ? (p.role === "cc" ? "received (client copied)" : "received") : "sent"}${p.outcome ? ` · ${p.outcome}` : ""}`;
    case "text_logged": return "Text sent from the office phone";
    case "meeting_logged": return `Meeting${p.outcome ? ` · ${p.outcome}` : ""}`;
    case "note_added": return "Note";
    case "follow_up_done": return `Follow-up done${p.reason ? ` (${p.reason})` : p.viaActivity ? ` (by logging a ${p.viaActivity})` : ""}`;
    case "follow_up_set": return `Follow-up set for ${fmtDateTime(e.newValue)}${p.note ? ` · ${p.note}` : ""}`;
    case "converted": return `Converted · ${fmtMoney(p.contractValue)} in ${p.daysToConvert} days`;
    case "returning_inquiry": return `Submitted again${p.form ? ` via ${p.form === "quote_builder" ? "Quote Builder" : "Contact Us"}` : ""}`;
    case "merged": return e.field === "duplicateOfId" ? "Merged into another record" : `Merged ${p.mergedRecordId ?? "a record"} into this lead`;
    case "status_changed": return `${FIELD_LABELS.status ?? "Status"}${p.via === "setmore" ? " · from a Setmore booking" : p.via === "goodshuffle" ? " · from Goodshuffle" : ""}${Array.isArray(p.checklistOverride) && p.checklistOverride.length ? ` · moved with ${p.checklistOverride.length} exit item${p.checklistOverride.length === 1 ? "" : "s"} open (${p.checklistOverride.join(", ")})` : ""}`;
    case "checklist_ticked": return `${e.newValue === "done" ? "Ticked" : "Unticked"}: ${p.item ?? "exit item"}`;
    case "assigned": return e.newValue ? `Assigned to ${users[e.newValue] ?? "someone"}${p.ruleName ? ` (rule: ${p.ruleName})` : p.how === "manual" ? " manually" : ""}` : "Unassigned";
    default: return FIELD_LABELS[e.field ?? ""] ?? human(e.type);
  }
}

export function Timeline({ events: all, users, leadRecordId, showSystem }: { events: TimelineEvent[]; users: Record<string, string>; leadRecordId: string; showSystem?: boolean }) {
  // derived bookkeeping (stage timestamps, normalized email/phone) is recorded but only shown under "Field changes"
  const events = showSystem ? all : all.filter((e) => !SYSTEM_DETAIL.has(e.field ?? ""));
  if (!events.length) return <p className="text-sm text-muted">Nothing here yet.</p>;
  return (
    <ol className="relative space-y-3 border-l border-rule pl-5">
      {events.map((e) => {
        const p = e.payload ?? {};
        const who = e.actorName ?? (e.actorKind === "webhook" ? "Website" : e.actorKind === "import" ? "Import" : "System");
        const isChange = e.field && e.type !== "assigned" && !["merged", "follow_up_set"].includes(e.type);
        const subtle = SYSTEM_DETAIL.has(e.field ?? "");
        return (
          <li key={e.id} className={`relative ${subtle ? "opacity-70" : ""}`}>
            <span className="absolute -left-[27px] flex h-4 w-4 items-center justify-center border border-rule bg-surface text-[9px] text-muted" aria-hidden>
              {ICON[e.type] ?? "·"}
            </span>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span className="font-semibold">
                {describeEvent(e, users)}
                {e.recordId !== leadRecordId && <span className="ml-2 font-mono text-xs font-normal text-muted">{e.recordId}</span>}
              </span>
              <span className="text-xs text-muted tabular">
                {who} · <time dateTime={e.at}>{fmtDateTime(e.at)}</time>
              </span>
            </div>
            {isChange && (
              <p className="text-sm">
                <span className="text-muted line-through decoration-muted/50">{fmtVal(e.field, e.oldValue, users)}</span>
                <span className="mx-1.5 text-muted">→</span>
                <span>{fmtVal(e.field, e.newValue, users)}</span>
              </p>
            )}
            {p.summary ? <p className="mt-0.5 text-sm whitespace-pre-wrap text-ink/90">{p.summary}</p> : null}
            {(e.type === "created" || e.type === "returning_inquiry") && (p.message || p.raw?.message || p.fields?.message) ? (
              <p className="mt-0.5 text-sm whitespace-pre-wrap text-ink/80">“{p.message ?? p.raw?.message ?? p.fields?.message}”</p>
            ) : null}
            {(e.type === "created" || e.type === "imported" || e.type === "returning_inquiry") && (p.raw || p.row) ? (
              <details className="mt-1 text-xs">
                <summary className="cursor-pointer text-muted">Raw {e.type === "imported" ? "import row" : "submission"}</summary>
                <pre className="mt-1 max-h-64 overflow-auto rounded bg-paper p-2">{JSON.stringify(p.raw ?? p.row, null, 2)}</pre>
              </details>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
