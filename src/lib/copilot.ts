import type { Status } from "@/db/schema";
import type { ContactFacts, NextStep } from "@/lib/playbook";
import { ACTION_LABELS } from "@/lib/playbook";

/**
 * Copilot: what the record already tells us, said plainly, with one-click updates.
 * Rules only (no model): every item names its source. It never sends anything: drafts open the message panel,
 * where a person sends. One-click updates go through the normal server actions (updateLead / setFollowUp), and
 * the server recomputes this list before applying one, so only a suggestion shown here can be applied.
 */
export interface CopilotLead {
  status: Status;
  firstName: string | null;
  createdAt: Date;
  contactedAt: Date | null;
  lastContactedAt: Date | null;
  nextFollowUpAt: Date | null;
  proposalSentAt: Date | null;
  goodshuffleStatus: string | null;
  eventDate: string | null;
  phone: string | null;
  email: string | null;
  smsOptOutAt: Date | null;
  emailOptOutAt: Date | null;
  ownerId: string | null;
}

export interface CopilotCfg {
  staleContactDays: number;
  /** the default follow-up for the lead's stage (suggestNextFollowUp), computed by the caller */
  suggestedFollowUp: Date;
}

export type CopilotAction =
  | { kind: "follow_up"; dueAt: string }
  | { kind: "status"; status: Status; lostReason?: "no_response" };

export interface CopilotSuggestion { id: string; title: string; why: string; source: string; cta: string; action: CopilotAction }
export interface CopilotRisk { id: string; text: string }
export interface CopilotDraft { purpose: NonNullable<NextStep["purpose"]>; title: string; why: string; cta: string }
export interface Copilot { draft: CopilotDraft | null; suggestions: CopilotSuggestion[]; risks: CopilotRisk[] }

const DAY = 86_400_000;
const OPEN: Status[] = ["new", "contacted", "consult_scheduled", "consult_held", "proposal_sent", "on_hold"];
const d = (a: Date, b: Date) => Math.floor((a.getTime() - b.getTime()) / DAY);
const day = (x: Date) => x.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Toronto" });

export function copilot(
  l: CopilotLead,
  f: ContactFacts,
  step: NextStep,
  check: { busy: boolean; booked: number } | null,
  now: Date,
  cfg: CopilotCfg,
): Copilot {
  const open = OPEN.includes(l.status);
  const risks: CopilotRisk[] = [];
  const suggestions: CopilotSuggestion[] = [];

  // the drafted message for the next step (the person sends it)
  const canSend = (!!l.phone && !l.smsOptOutAt) || (!!l.email && !l.emailOptOutAt);
  const draft = step.purpose && canSend ? { purpose: step.purpose, title: step.title, why: step.why, cta: ACTION_LABELS[step.purpose] } : null;

  if (open) {
    const last = [l.lastContactedAt, f.lastOutboundAt].filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    if (last && d(now, last) >= cfg.staleContactDays) risks.push({ id: "stale", text: `No contact in ${d(now, last)} days` });
    if (l.nextFollowUpAt && l.nextFollowUpAt < now) risks.push({ id: "overdue", text: `Follow-up ${d(now, l.nextFollowUpAt) || "<1"} day${d(now, l.nextFollowUpAt) === 1 ? "" : "s"} late` });
    if (check?.busy) risks.push({ id: "date_full", text: `Their date already has ${check.booked} booked event${check.booked === 1 ? "" : "s"}` });
    if (l.smsOptOutAt && l.emailOptOutAt) risks.push({ id: "opted_out", text: "Opted out of texts and email: call only" });
    if (f.lastInboundAt && (!f.lastOutboundAt || f.lastInboundAt > f.lastOutboundAt)) risks.push({ id: "unanswered", text: `They wrote ${d(now, f.lastInboundAt) || "today"}${d(now, f.lastInboundAt) ? " days ago" : ""} and haven't heard back` });

    // they've been contacted (an email or text went out) but the stage still says New
    if (l.status === "new" && (f.lastOutboundAt || l.contactedAt)) {
      suggestions.push({ id: "mark_contacted", title: "Mark as Contacted", why: `A message went out ${day((f.lastOutboundAt ?? l.contactedAt)!)}.`, source: "From the timeline", cta: "Mark Contacted", action: { kind: "status", status: "contacted" } });
    }
    // a Goodshuffle quote went out but the stage hasn't caught up
    if (l.goodshuffleStatus === "quote_sent" && ["new", "contacted", "consult_scheduled", "consult_held"].includes(l.status)) {
      suggestions.push({ id: "mark_quoted", title: "Move to Quote out", why: "Goodshuffle shows a quote sent for this lead.", source: "From Goodshuffle", cta: "Move to Quote out", action: { kind: "status", status: "proposal_sent" } });
    }
    // no follow-up, or it's late: set the usual one for this stage
    if (!l.nextFollowUpAt || l.nextFollowUpAt < now) {
      const late = !!l.nextFollowUpAt;
      suggestions.push({ id: "set_follow_up", title: late ? `Move the late follow-up to ${day(cfg.suggestedFollowUp)}` : `Set a follow-up for ${day(cfg.suggestedFollowUp)}`, why: late ? "It's past due; this moves it rather than adding another." : "There's no follow-up on this lead.", source: "Your follow-up settings", cta: late ? "Move follow-up" : "Set follow-up", action: { kind: "follow_up", dueAt: cfg.suggestedFollowUp.toISOString() } });
    }
    // three quote follow-ups, three weeks, no reply: offer to close (Lost, no response). Never offered for Won.
    if (step.title === "Decide: keep or close" && l.status === "proposal_sent") {
      suggestions.push({ id: "close_no_response", title: "Close as Lost: no response", why: step.why, source: "Quote follow-up schedule", cta: "Mark Lost", action: { kind: "status", status: "lost", lostReason: "no_response" } });
    }
  }
  return { draft, suggestions, risks };
}
