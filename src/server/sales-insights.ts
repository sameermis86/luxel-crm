import { and, desc, gte, isNull, lt, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { leads, users } from "@/db/schema";
import { budgetBucket, nextQuoteStepAt, quoteStepDue, QUOTE_STEPS, speedBucket, venueKey } from "@/lib/playbook";
import { venueResolver } from "./venues";
import { contactFacts } from "./playbook";

const live = and(isNull(leads.duplicateOfId), isNull(leads.archivedAt));
const DAY = 86_400_000;

/** Open quotes and where each stands in the day 2 / 7 / 14 follow-up schedule. */
export async function quotesBoard(tx: Tx, now: Date) {
  const rows = await tx
    .select({
      id: leads.id, recordId: leads.recordId, firstName: leads.firstName, lastName: leads.lastName, eventType: leads.eventType, eventDate: leads.eventDate,
      venueName: leads.venueName, quoteValue: leads.quoteValue, estimateTotal: leads.estimateTotal, proposalSentAt: leads.proposalSentAt, createdAt: leads.createdAt,
      status: leads.status, ownerName: users.name,
    })
    .from(leads)
    .leftJoin(users, sql`${users.id} = ${leads.ownerId}`)
    .where(and(live, sql`${leads.status} not in ('won','lost','unqualified','not_reachable')`, sql`(${leads.status} = 'proposal_sent' or ${leads.goodshuffleStatus} = 'quote_sent')`));
  const facts = await contactFacts(tx, rows.map((r) => r.id), now);
  const list = rows.map((r) => {
    const f = facts.get(r.id)!;
    const sent = r.proposalSentAt ?? r.createdAt;
    const due = quoteStepDue(sent, f.followUpsSinceQuote, now);
    const nextAt = nextQuoteStepAt(sent, f.followUpsSinceQuote);
    const daysOut = Math.floor((now.getTime() - sent.getTime()) / DAY);
    const replied = !!f.lastInboundAt && f.lastInboundAt > sent && (!f.lastOutboundAt || f.lastInboundAt > f.lastOutboundAt);
    const state: "reply" | "due" | "decide" | "waiting" = replied ? "reply" : due ? "due" : f.followUpsSinceQuote >= QUOTE_STEPS.length && daysOut >= 21 ? "decide" : "waiting";
    return { ...r, value: r.quoteValue ?? r.estimateTotal, sent, daysOut, followUps: f.followUpsSinceQuote, step: due?.step ?? null, nextAt, state };
  });
  const order = { reply: 0, due: 1, decide: 2, waiting: 3 };
  list.sort((a, b) => order[a.state] - order[b.state] || (a.nextAt?.getTime() ?? Infinity) - (b.nextAt?.getTime() ?? Infinity) || b.daysOut - a.daysOut);
  // lost in the last 120 days with no reason (usually synced from Goodshuffle): worth filling in
  const noReason = await tx
    .select({ id: leads.id, recordId: leads.recordId, firstName: leads.firstName, lastName: leads.lastName, eventDate: leads.eventDate, lostAt: leads.lostAt })
    .from(leads)
    .where(and(live, sql`${leads.status} = 'lost' and ${leads.lostReason} is null`, gte(leads.lostAt, new Date(now.getTime() - 120 * DAY))))
    .orderBy(desc(leads.lostAt))
    .limit(50);
  return { list, noReason };
}

export interface WinLossRow { key: string; won: number; lost: number; rate: number | null }

/**
 * Win/loss for decided leads (Won or Lost) that inquired in [from, to): overall and by source, venue,
 * budget, event type and how fast we first replied; plus why we lost.
 */
/** Buckets read in their natural order (fastest first, smallest first), not by size. */
const inOrder = <T extends { key: string }>(groups: T[], order: string[]) => [...groups].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));

export async function winLoss(tx: Tx, from: Date, to: Date) {
  const rows = await tx
    .select({
      status: leads.status, source: leads.source, venueName: leads.venueName, eventType: leads.eventType, lostReason: leads.lostReason,
      budget: sql<number | null>`coalesce(${leads.quoteValue}, ${leads.estimateTotal}, ${leads.budgetMax}, ${leads.budgetMin})::float`,
      createdAt: leads.createdAt, firstReplyAt: leads.contactedAt, // our first contact (leads.firstReplyAt is the client's reply)
      quoted: sql<boolean>`${leads.proposalSentAt} is not null or ${leads.goodshuffleStatus} in ('quote_sent','signed','action_needed','lost')`,
    })
    .from(leads)
    .where(and(live, gte(leads.createdAt, from), lt(leads.createdAt, to), sql`${leads.status} in ('won','lost')`));
  const group = (key: (r: (typeof rows)[number]) => string | null, min = 1): WinLossRow[] => {
    const m = new Map<string, { won: number; lost: number }>();
    for (const r of rows) {
      const k = key(r);
      if (!k) continue;
      const g = m.get(k) ?? { won: 0, lost: 0 };
      if (r.status === "won") g.won++;
      else g.lost++;
      m.set(k, g);
    }
    return [...m.entries()]
      .map(([k, g]) => ({ key: k, ...g, rate: g.won + g.lost ? g.won / (g.won + g.lost) : null }))
      .filter((g) => g.won + g.lost >= min)
      .sort((a, b) => b.won + b.lost - (a.won + a.lost));
  };
  const venueNames = new Map<string, string>();
  const { keyOf } = await venueResolver(tx);
  for (const r of rows) {
    const k = keyOf(r.venueName);
    // label: a name that is the venue's own (not one merged into it), else the first seen
    if (k && (!venueNames.has(k) || (venueKey(r.venueName) === k && venueKey(venueNames.get(k)) !== k))) venueNames.set(k, r.venueName!);
  }
  const won = rows.filter((r) => r.status === "won").length;
  const lost = rows.length - won;
  const reasons = new Map<string, number>();
  for (const r of rows) if (r.status === "lost") reasons.set(r.lostReason ?? "not_given", (reasons.get(r.lostReason ?? "not_given") ?? 0) + 1);
  const quotedRows = rows.filter((r) => r.quoted);
  const quotedWon = quotedRows.filter((r) => r.status === "won").length;
  return {
    total: { won, lost, rate: rows.length ? won / rows.length : null },
    quoted: { won: quotedWon, lost: quotedRows.length - quotedWon, rate: quotedRows.length ? quotedWon / quotedRows.length : null },
    bySource: group((r) => r.source),
    byVenue: group((r) => keyOf(r.venueName), 2).slice(0, 12).map((g) => ({ ...g, label: venueNames.get(g.key) ?? g.key })),
    byBudget: inOrder(group((r) => budgetBucket(r.budget)), ["Under $3k", "$3k–7.5k", "$7.5k–15k", "$15k+", "Not known"]),
    byType: group((r) => r.eventType),
    bySpeed: inOrder(group((r) => speedBucket(r.createdAt, r.firstReplyAt)), ["Within 1 hour", "1–4 hours", "4–24 hours", "Over a day", "No reply logged"]),
    reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
  };
}

/** Historical quote win rate (decided quotes, last 12 months): used to weight open quotes in the forecast. */
export async function quoteWinRate(tx: Tx, now: Date, fallback: number): Promise<{ rate: number; decided: number; fromHistory: boolean }> {
  const w = await winLoss(tx, new Date(now.getTime() - 365 * DAY), now);
  const decided = w.quoted.won + w.quoted.lost;
  // too little history: the setting's cautious default
  const fromHistory = decided >= 10 && w.quoted.rate != null;
  return { rate: fromHistory ? w.quoted.rate! : fallback, decided, fromHistory };
}

/**
 * How fast we first replied to inquiries that came in between from and to (Toronto dates): median hours and
 * the share answered within 1 and 4 hours. First reply = when the lead was first contacted (as in the weekly summary).
 */
export async function replySpeed(tx: Tx, from: Date, to: Date) {
  const [r] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      replied: sql<number>`count(${leads.contactedAt})::int`,
      median: sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from (${leads.contactedAt} - ${leads.createdAt})) / 3600) filter (where ${leads.contactedAt} is not null)`,
      in1: sql<number>`count(*) filter (where ${leads.contactedAt} <= ${leads.createdAt} + interval '1 hour')::int`,
      in4: sql<number>`count(*) filter (where ${leads.contactedAt} <= ${leads.createdAt} + interval '4 hours')::int`,
    })
    .from(leads)
    .where(and(live, gte(leads.createdAt, from), lt(leads.createdAt, to), sql`${leads.captureChannel} is not null`));
  return r;
}
