import { and, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { appointments, leadEvents, leads, opsEvents, type Lead } from "@/db/schema";
import { addDaysToDate } from "@/lib/dates";
import type { PurposeOptionData } from "@/lib/playbook-options";
import type { Settings } from "@/lib/config/defaults";
import { CLIENT_PURPOSES, type ContactFacts, type Purpose } from "@/lib/playbook";
import { clientEligibility, emailEligibility, replyEligibility, smsEligibility, textable } from "@/lib/sms";

type Ok = { ok: true } | { ok: false; reason: string };

/** Contact history per lead (outbound = we emailed/texted/called; inbound = they emailed us). */
export async function contactFacts(tx: Tx, leadIds: string[], now: Date): Promise<Map<string, ContactFacts>> {
  const out = new Map<string, ContactFacts>();
  if (!leadIds.length) return out;
  const at = sql`coalesce((${leadEvents.payload}->>'occurredAt')::timestamptz, ${leadEvents.at})`;
  const outbound = sql`(${leadEvents.type} in ('text_logged', 'call_logged') or (${leadEvents.type} = 'email_logged' and ${leadEvents.payload}->>'direction' = 'outbound'))`;
  const inbound = sql`(${leadEvents.type} = 'email_logged' and ${leadEvents.payload}->>'direction' = 'inbound' and coalesce(${leadEvents.payload}->>'role', 'from') = 'from')`;
  const toDate = (v: unknown) => (v ? new Date(v as string) : null);
  const rows = await tx
    .select({
      leadId: leadEvents.leadId,
      lastOut: sql<string | null>`max(${at}) filter (where ${outbound})`,
      lastIn: sql<string | null>`max(${at}) filter (where ${inbound})`,
      sinceQuote: sql<number>`count(*) filter (where ${outbound} and ${leads.proposalSentAt} is not null and ${at} > ${leads.proposalSentAt} + interval '1 hour')::int`,
      review: sql<string | null>`max(${at}) filter (where ${outbound} and ${leadEvents.payload}->>'purpose' = 'review')`,
      anniversary: sql<string | null>`max(${at}) filter (where ${outbound} and ${leadEvents.payload}->>'purpose' = 'anniversary')`,
    })
    .from(leadEvents)
    .innerJoin(leads, sql`${leads.id} = ${leadEvents.leadId}`)
    .where(inArray(leadEvents.leadId, leadIds))
    .groupBy(leadEvents.leadId);
  const consults = await tx
    .select({ leadId: appointments.leadId, next: sql<string>`min(${appointments.startsAt})` })
    .from(appointments)
    .where(and(inArray(appointments.leadId, leadIds), sql`${appointments.status} = 'confirmed' and ${appointments.startsAt} >= ${now.toISOString()}::timestamptz`))
    .groupBy(appointments.leadId);
  const consultBy = new Map(consults.map((c) => [c.leadId!, new Date(c.next)]));
  for (const id of leadIds) {
    const r = rows.find((x) => x.leadId === id);
    out.set(id, {
      lastOutboundAt: toDate(r?.lastOut),
      lastInboundAt: toDate(r?.lastIn),
      followUpsSinceQuote: r?.sinceQuote ?? 0,
      reviewAskedAt: toDate(r?.review),
      anniversarySentAt: toDate(r?.anniversary),
      nextConsultAt: consultBy.get(id) ?? null,
    });
  }
  return out;
}

/** May a person send this kind of message to this lead now, by this channel? (CASL; the server always re-checks.) */
export function messageEligibility(lead: Lead, purpose: Purpose, channel: "email" | "text", s: Settings, now: Date, lastInboundAt: Date | null, mailboxConnected: boolean): Ok {
  if (channel === "email" && !mailboxConnected) return { ok: false, reason: "The info@ mailbox isn't connected" };
  if (channel === "text" && !textable(lead.phoneE164)) return { ok: false, reason: "No Canadian/US mobile number" };
  const email = lead.emailNormalized ?? lead.email;
  if (CLIENT_PURPOSES.includes(purpose)) {
    return clientEligibility({ status: lead.status, wonAt: lead.wonAt, eventDate: lead.eventDate, optOutAt: channel === "email" ? lead.emailOptOutAt : lead.smsOptOutAt, contact: channel === "email" ? email : lead.phoneE164 }, now);
  }
  if (purpose === "reply") {
    if (channel === "text") return { ok: false, reason: "Replies go by email" };
    return replyEligibility({ ...lead, email }, lastInboundAt, now, s.sms.consentDays);
  }
  const rules = { ...s.sms, minDaysBetween: 0 };
  return channel === "email" ? emailEligibility({ ...lead, email }, now, rules, null) : smsEligibility(lead, now, rules, null);
}

/* ----------------------------- message options for a lead ----------------------------- */

export type { PurposeOptionData };

/** The kinds of message that fit this lead now, each with its templates and channel availability. */
export function messageOptions(lead: Lead, facts: ContactFacts, s: Settings, now: Date, mailboxConnected: boolean, reply: { subject: string } | null): PurposeOptionData[] {
  const open = !["won", "lost", "unqualified", "not_reachable"].includes(lead.status);
  const quoteOut = lead.status === "proposal_sent" || lead.goodshuffleStatus === "quote_sent";
  const wanted: Purpose[] = [];
  if (facts.lastInboundAt) wanted.push("reply");
  if (open && !facts.lastOutboundAt && !lead.contactedAt) wanted.push("first_reply");
  if (open && quoteOut) wanted.push("quote_follow_up");
  if (open) wanted.push("reminder");
  if (lead.status === "won" && lead.eventDate && lead.eventDate < now.toISOString().slice(0, 10)) wanted.push("review", "anniversary");
  return wanted.map((purpose) => {
    const e = messageEligibility(lead, purpose, "email", s, now, facts.lastInboundAt, mailboxConnected);
    const t = purpose === "reply" ? ({ ok: false, reason: "Replies go by email" } as const) : messageEligibility(lead, purpose, "text", s, now, facts.lastInboundAt, mailboxConnected);
    const email =
      purpose === "reply"
        ? [{ label: "Reply", subject: reply?.subject ? (/^re:/i.test(reply.subject) ? reply.subject : `Re: ${reply.subject}`) : "Re: your inquiry", body: "Hi {first_name},\n\n" }]
        : purpose === "reminder"
          ? s.emailReminders.templates
          : s.playbook.email[purpose];
    const sms = purpose === "reply" ? [] : purpose === "reminder" ? s.sms.templates : s.playbook.sms[purpose];
    const notes = [!t.ok && purpose !== "reply" ? `Text: ${t.reason.toLowerCase()}.` : null, !e.ok ? `Email: ${e.reason.toLowerCase()}.` : null].filter(Boolean);
    return {
      purpose,
      canText: t.ok,
      canEmail: e.ok,
      note: notes.length ? notes.join(" ") : null,
      sms,
      email,
      initialIndex: purpose === "quote_follow_up" ? Math.min(facts.followUpsSinceQuote, 2) : 0,
    };
  });
}

/** Last email they sent us: subject and Message-ID, so a reply threads in their mail app. */
export async function lastInboundEmail(tx: Tx, leadId: string): Promise<{ subject: string; messageId: string | null } | null> {
  const [e] = await tx
    .select({ payload: leadEvents.payload })
    .from(leadEvents)
    .where(and(sql`${leadEvents.leadId} = ${leadId}`, sql`${leadEvents.type} = 'email_logged' and ${leadEvents.payload}->>'direction' = 'inbound'`))
    .orderBy(sql`coalesce((${leadEvents.payload}->>'occurredAt')::timestamptz, ${leadEvents.at}) desc`)
    .limit(1);
  const p = e?.payload as { summary?: string; messageId?: string } | undefined;
  return p ? { subject: p.summary ?? "", messageId: p.messageId && p.messageId.includes("@") ? (p.messageId.startsWith("<") ? p.messageId : `<${p.messageId}>`) : null } : null;
}

/* ----------------------------- date check ----------------------------- */


export interface DateCheck {
  date: string;
  sameDay: { kind: "booked" | "quote"; label: string; venue: string | null; leadId: string | null }[];
  weekend: { date: string; booked: number; quotes: number }[];
  max: number;
  busy: boolean;
}

/**
 * "Can we take this date?": events already signed that day (Ops board from Goodshuffle, plus Won leads not on
 * the board yet) and open quotes for the same day, with the days either side.
 */
export async function dateCheck(tx: Tx, date: string, excludeLeadId: string | null, maxPerDay: number): Promise<DateCheck> {
  const from = addDaysToDate(date, -1), to = addDaysToDate(date, 1);
  const ops = await tx
    .select({ day: opsEvents.eventDate, name: opsEvents.name, venue: opsEvents.venue, leadId: opsEvents.leadId })
    .from(opsEvents)
    .where(sql`${opsEvents.eventDate} between ${from} and ${to} and ${opsEvents.goneAt} is null`);
  const onBoard = new Set(ops.map((o) => o.leadId).filter(Boolean));
  const ls = await tx
    .select({ id: leads.id, day: leads.eventDate, status: leads.status, gs: leads.goodshuffleStatus, venue: leads.venueName, recordId: leads.recordId })
    .from(leads)
    .where(sql`${leads.eventDate} between ${from} and ${to} and ${leads.duplicateOfId} is null and ${leads.archivedAt} is null and (${leads.status} = 'won' or ${leads.status} = 'proposal_sent' or ${leads.goodshuffleStatus} = 'quote_sent')`);
  const items = [
    ...ops.map((o) => ({ day: o.day, kind: "booked" as const, label: o.name, venue: o.venue, leadId: o.leadId })),
    ...ls.filter((l) => l.id !== excludeLeadId && !onBoard.has(l.id)).map((l) => ({ day: l.day!, kind: l.status === "won" ? ("booked" as const) : ("quote" as const), label: l.recordId, venue: l.venue, leadId: l.id })),
  ].filter((i) => !excludeLeadId || i.leadId !== excludeLeadId);
  const sameDay = items.filter((i) => i.day === date).map(({ day: _d, ...rest }) => rest);
  const weekend = [from, date, to].map((d) => ({ date: d, booked: items.filter((i) => i.day === d && i.kind === "booked").length, quotes: items.filter((i) => i.day === d && i.kind === "quote").length }));
  const booked = sameDay.filter((i) => i.kind === "booked").length;
  return { date, sameDay, weekend, max: maxPerDay, busy: booked >= maxPerDay };
}

/** How full each date is, for many dates at once (same rules as dateCheck: the ops board and won leads are booked,
 *  open quotes are quotes). Read-only, for the leads list's date column. */
export async function dateLoads(tx: Tx, dates: string[], maxPerDay: number): Promise<Record<string, { booked: number; quotes: number; busy: boolean }>> {
  const uniq = [...new Set(dates.filter(Boolean))];
  if (!uniq.length) return {};
  const list = sql.join(uniq.map((d) => sql`${d}::date`), sql`, `);
  const ops = await tx
    .select({ day: opsEvents.eventDate, leadId: opsEvents.leadId })
    .from(opsEvents)
    .where(sql`${opsEvents.eventDate} in (${list}) and ${opsEvents.goneAt} is null`);
  const onBoard = new Set(ops.map((o) => o.leadId).filter(Boolean));
  const ls = await tx
    .select({ id: leads.id, day: leads.eventDate, status: leads.status })
    .from(leads)
    .where(sql`${leads.eventDate} in (${list}) and ${leads.duplicateOfId} is null and ${leads.archivedAt} is null and (${leads.status} = 'won' or ${leads.status} = 'proposal_sent' or ${leads.goodshuffleStatus} = 'quote_sent')`);
  const out: Record<string, { booked: number; quotes: number; busy: boolean }> = {};
  for (const d of uniq) out[d] = { booked: 0, quotes: 0, busy: false };
  for (const o of ops) if (out[o.day]) out[o.day].booked++;
  for (const l of ls) if (l.day && out[l.day] && !onBoard.has(l.id)) l.status === "won" ? out[l.day].booked++ : out[l.day].quotes++;
  for (const d of uniq) out[d].busy = out[d].booked >= maxPerDay;
  return out;
}

/** Dates from `from` to `to` that have booked events or open quotes, soonest first (same rules as dateCheck).
 *  Read-only, for Home's "Upcoming events" and "Dates filling up". */
export async function upcomingDates(tx: Tx, from: string, to: string, maxPerDay: number) {
  const ops = await tx
    .select({ day: opsEvents.eventDate, name: opsEvents.name, venue: opsEvents.venue, leadId: opsEvents.leadId })
    .from(opsEvents)
    .where(sql`${opsEvents.eventDate} between ${from} and ${to} and ${opsEvents.goneAt} is null`);
  const onBoard = new Set(ops.map((o) => o.leadId).filter(Boolean));
  const ls = await tx
    .select({ id: leads.id, day: leads.eventDate, status: leads.status, first: leads.firstName, last: leads.lastName, partner: leads.partnerName, venue: leads.venueName, value: leads.quoteValue })
    .from(leads)
    .where(sql`${leads.eventDate} between ${from} and ${to} and ${leads.duplicateOfId} is null and ${leads.archivedAt} is null and (${leads.status} = 'won' or ${leads.status} = 'proposal_sent' or ${leads.goodshuffleStatus} = 'quote_sent')`);
  type Item = { kind: "booked" | "quote"; label: string; venue: string | null; leadId: string | null; value: number | null };
  const days = new Map<string, Item[]>();
  const add = (d: string, i: Item) => days.set(d, [...(days.get(d) ?? []), i]);
  for (const o of ops) add(o.day, { kind: "booked", label: o.name, venue: o.venue, leadId: o.leadId, value: null });
  for (const l of ls) if (l.day && !onBoard.has(l.id)) add(l.day, { kind: l.status === "won" ? "booked" : "quote", label: [[l.first, l.last].filter(Boolean).join(" "), l.partner].filter(Boolean).join(" & ") || "No name given", venue: l.venue, leadId: l.id, value: l.value });
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => {
    const booked = items.filter((i) => i.kind === "booked").length;
    return { date, items, booked, quotes: items.length - booked, full: booked >= maxPerDay };
  });
}

/* ----------------------------- client care (reviews, anniversaries) ----------------------------- */

/** Booked clients due a thank-you/review ask or an anniversary note (each opens a drafted message). */
export async function clientCareQueue(tx: Tx, now: Date, today: string) {
  const { nextStep } = await import("@/lib/playbook");
  const rows = await tx
    .select()
    .from(leads)
    .where(
      sql`${leads.status} = 'won' and ${leads.duplicateOfId} is null and ${leads.archivedAt} is null and ${leads.eventDate} is not null
        and ${leads.eventDate} < ${today}::date
        and (${leads.eventDate} >= ${today}::date - 60 or ${leads.eventDate} >= ${today}::date - 740)`,
    );
  const facts = await contactFacts(tx, rows.map((r) => r.id), now);
  return rows
    .map((l) => ({ lead: l, step: nextStep(l, facts.get(l.id)!, now, today) }))
    .filter((x) => x.step.purpose === "review" || x.step.purpose === "anniversary")
    .sort((a, b) => (a.lead.eventDate ?? "").localeCompare(b.lead.eventDate ?? ""));
}
