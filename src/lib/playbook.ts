/**
 * The sales playbook: what to do next with a lead, and which drafted message fits. Pure: no I/O.
 * Drafts are only ever sent by a person (CASL; see docs/sms.md and docs/playbook.md).
 */
import type { Status } from "@/db/schema";

export const PURPOSES = ["first_reply", "reply", "quote_follow_up", "reminder", "review", "anniversary"] as const;
export type Purpose = (typeof PURPOSES)[number];

export const PURPOSE_LABELS: Record<Purpose, string> = {
  first_reply: "First reply",
  reply: "Reply",
  quote_follow_up: "Quote follow-up",
  reminder: "Reminder",
  review: "Review request",
  anniversary: "Anniversary note",
};

/** Messages to a client who booked (not a lead): CASL's 2-year window from the purchase. */
export const CLIENT_PURPOSES: Purpose[] = ["review", "anniversary"];

export interface PlaybookLead {
  status: Status;
  createdAt: Date;
  eventDate: string | null;
  proposalSentAt: Date | null;
  wonAt: Date | null;
  contactedAt: Date | null;
  firstReplyAt: Date | null;
  nextFollowUpAt: Date | null;
  goodshuffleStatus: string | null;
  /** optional, for wording: "Check in with Arjun", "Last contact 2 days ago" */
  firstName?: string | null;
  lastContactedAt?: Date | null;
}

/** What the next-step button does, as a verb: the panel opens with that draft, a person sends it. */
export const ACTION_LABELS: Record<Purpose, string> = {
  first_reply: "Draft first reply",
  reply: "Draft reply",
  quote_follow_up: "Draft quote follow-up",
  reminder: "Draft check-in",
  review: "Draft review request",
  anniversary: "Draft anniversary note",
};

export interface ContactFacts {
  lastOutboundAt: Date | null;
  lastInboundAt: Date | null;
  /** outbound emails/texts since the quote went out */
  followUpsSinceQuote: number;
  reviewAskedAt: Date | null;
  anniversarySentAt: Date | null;
  nextConsultAt: Date | null;
}

export interface NextStep {
  /** what the message panel should open on (null: nothing to send) */
  purpose: Purpose | null;
  title: string;
  why: string;
  urgency: "now" | "soon" | "later" | "none";
  /** link instead of a message (e.g. the consultation prep sheet) */
  href?: "prep";
}

const DAY = 86_400_000;
const days = (a: Date, b: Date) => Math.floor((a.getTime() - b.getTime()) / DAY);
const hours = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / 3_600_000);
const CLOSED: Status[] = ["lost", "unqualified", "not_reachable"];

/** The quote follow-up schedule: days after the quote went out for follow-up 1, 2 and 3. */
export const QUOTE_STEPS = [2, 7, 14] as const;

/** Which quote follow-up is due (1-based), or null if none is due yet / all were sent. */
export function quoteStepDue(proposalSentAt: Date, followUpsSinceQuote: number, now: Date): { step: number; dueAt: Date } | null {
  if (followUpsSinceQuote >= QUOTE_STEPS.length) return null;
  const dueAt = new Date(proposalSentAt.getTime() + QUOTE_STEPS[followUpsSinceQuote] * DAY);
  return dueAt <= now ? { step: followUpsSinceQuote + 1, dueAt } : null;
}

export function nextQuoteStepAt(proposalSentAt: Date, followUpsSinceQuote: number): Date | null {
  if (followUpsSinceQuote >= QUOTE_STEPS.length) return null;
  return new Date(proposalSentAt.getTime() + QUOTE_STEPS[followUpsSinceQuote] * DAY);
}

/** The event has happened (Toronto date string compare is enough at day precision). */
const eventPassed = (eventDate: string | null, today: string) => !!eventDate && eventDate < today;

/** This year's anniversary of the event, as YYYY-MM-DD. */
export function anniversaryThisYear(eventDate: string, today: string): string {
  const y = Number(today.slice(0, 4));
  const md = eventDate.slice(5) === "02-29" ? "02-28" : eventDate.slice(5);
  return `${y}-${md}`;
}

/** One clear next step for a lead. `today` is the Toronto date. */
export function nextStep(l: PlaybookLead, f: ContactFacts, now: Date, today: string): NextStep {
  if (CLOSED.includes(l.status)) return { purpose: null, title: "Closed", why: "Nothing to do unless they get back in touch.", urgency: "none" };

  // they wrote and we haven't answered: always first
  if (f.lastInboundAt && (!f.lastOutboundAt || f.lastInboundAt > f.lastOutboundAt) && now.getTime() - f.lastInboundAt.getTime() < 30 * DAY) {
    return { purpose: "reply", title: "Reply to their email", why: `They wrote ${ago(now, f.lastInboundAt)} and haven't heard back.`, urgency: "now" };
  }

  if (l.status === "won") {
    if (eventPassed(l.eventDate, today)) {
      const since = days(new Date(today + "T12:00:00Z"), new Date(l.eventDate! + "T12:00:00Z"));
      if (!f.reviewAskedAt && since >= 2 && since <= 60) return { purpose: "review", title: "Ask for a review", why: `Their event was ${since} days ago. A thank-you with the review link works best in the first few weeks.`, urgency: since <= 14 ? "now" : "soon" };
      const ann = anniversaryThisYear(l.eventDate!, today);
      const toAnn = days(new Date(ann + "T12:00:00Z"), new Date(today + "T12:00:00Z"));
      const wonAgo = l.wonAt ? days(now, l.wonAt) : since;
      const sentThisYear = f.anniversarySentAt && f.anniversarySentAt.getUTCFullYear() === Number(today.slice(0, 4));
      if (since >= 300 && toAnn >= -3 && toAnn <= 14 && wonAgo < 730 && !sentThisYear)
        return { purpose: "anniversary", title: "Send an anniversary note", why: `Their anniversary is ${toAnn === 0 ? "today" : toAnn > 0 ? `in ${toAnn} days` : `${-toAnn} days ago`}. A warm note (and a referral ask) keeps Luxel in mind.`, urgency: "soon" };
      return { purpose: null, title: "Client", why: "Event done. Nothing due right now.", urgency: "none" };
    }
    return { purpose: null, title: "Booked", why: l.eventDate ? `Event on ${l.eventDate}. Ops takes it from the signed contract.` : "Signed. Ops takes it from the contract.", urgency: "none" };
  }

  if (f.nextConsultAt && f.nextConsultAt > now) {
    const inDays = days(f.nextConsultAt, now);
    return { purpose: null, href: "prep", title: "Prepare for the consultation", why: `Consultation ${inDays === 0 ? "today" : inDays === 1 ? "tomorrow" : `in ${inDays} days`}. The prep sheet has everything on one page.`, urgency: inDays <= 1 ? "now" : "later" };
  }

  // never answered: speed wins
  if (!l.contactedAt && !f.lastOutboundAt) {
    return { purpose: "first_reply", title: "Send the first reply", why: `They inquired ${ago(now, l.createdAt)}. The first good reply usually wins the booking.`, urgency: "now" };
  }

  const quoteOut = l.status === "proposal_sent" || l.goodshuffleStatus === "quote_sent";
  if (quoteOut && l.proposalSentAt) {
    const due = quoteStepDue(l.proposalSentAt, f.followUpsSinceQuote, now);
    if (due) return { purpose: "quote_follow_up", title: `Quote follow-up ${due.step} of ${QUOTE_STEPS.length}`, why: `Quote sent ${ago(now, l.proposalSentAt)}${f.followUpsSinceQuote ? `, ${f.followUpsSinceQuote} follow-up${f.followUpsSinceQuote === 1 ? "" : "s"} so far` : ", no follow-up yet"}, no reply.`, urgency: "now" };
    if (f.followUpsSinceQuote >= QUOTE_STEPS.length && days(now, l.proposalSentAt) >= 21)
      return { purpose: null, title: "Decide: keep or close", why: `Three follow-ups and no reply in ${days(now, l.proposalSentAt)} days. Mark it Lost (no response) with a reason, or set a later follow-up.`, urgency: "soon" };
    const at = nextQuoteStepAt(l.proposalSentAt, f.followUpsSinceQuote);
    return { purpose: null, title: "Waiting on the client", why: `Quote sent ${ago(now, l.proposalSentAt)}.${at ? ` Next follow-up ${fmtDay(at)}.` : ""}`, urgency: "later" };
  }

  if (l.nextFollowUpAt && l.nextFollowUpAt > now) return { purpose: null, title: "Waiting", why: `Next follow-up ${fmtDay(l.nextFollowUpAt)}.`, urgency: "later" };
  const last = [l.lastContactedAt ?? null, f.lastOutboundAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    purpose: "reminder",
    title: l.firstName ? `Check in with ${l.firstName}` : "Follow up",
    why: (l.nextFollowUpAt ? `Follow-up was due ${ago(now, l.nextFollowUpAt)}.` : "No follow-up is set.") + (last ? ` Last contact ${ago(now, last)}.` : ""),
    urgency: "now",
  };
}

function ago(now: Date, t: Date) {
  const h = hours(now, t);
  if (h < 1) return "just now";
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} days ago`;
}
const fmtDay = (d: Date) => d.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Toronto" });

/* ----------------------------- venues ----------------------------- */

/** A stable key for a venue name: "The Royal Ambassador Banquet Hall" ~ "royal ambassador". */
export function venueKey(name: string | null | undefined): string | null {
  if (!name) return null;
  const k = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    // "convention" and its usual misspellings ("convetion", "convension")
    .filter((w) => !/^conv[a-z]*ion$/.test(w))
    .filter((w) => w && !["the", "banquet", "hall", "halls", "event", "events", "centre", "center", "venue", "inc", "ltd", "and"].includes(w))
    .join(" ")
    .trim();
  return k.length >= 3 ? k : null;
}

/* ----------------------------- win/loss buckets ----------------------------- */

export function speedBucket(createdAt: Date, firstReplyAt: Date | null): string {
  if (!firstReplyAt) return "No reply logged";
  const h = (firstReplyAt.getTime() - createdAt.getTime()) / 3_600_000;
  if (h <= 1) return "Within 1 hour";
  if (h <= 4) return "1–4 hours";
  if (h <= 24) return "4–24 hours";
  return "Over a day";
}

export function budgetBucket(v: number | null): string {
  if (v == null || v <= 0) return "Not known";
  if (v < 3000) return "Under $3k";
  if (v < 7500) return "$3k–7.5k";
  if (v < 15000) return "$7.5k–15k";
  return "$15k+";
}
