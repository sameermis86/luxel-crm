import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { appointments, financeContracts, followUps, leadEvents, leads } from "@/db/schema";
import { addDaysToDate, startOfDayInTz } from "@/lib/dates";

/**
 * Weekly sales report: counts and totals only (no client names, emails or phones), for a Monday-start
 * week in Toronto time, with the previous week for comparison. Read-only. Used by the weekly sales
 * summary skill (luxel-brain/skills/weekly-sales-summary).
 */
export async function weeklySales(tx: Tx, weekStart: string, now = new Date()) {
  const from = startOfDayInTz(weekStart);
  const to = startOfDayInTz(addDaysToDate(weekStart, 7));
  const prevFrom = startOfDayInTz(addDaysToDate(weekStart, -7));
  const live = and(isNull(leads.duplicateOfId), isNull(leads.archivedAt));
  const n = sql<number>`count(*)::int`;

  const newBy = (a: Date, b: Date) =>
    tx.select({ channel: sql<string>`coalesce(${leads.captureChannel}::text, 'other')`, n }).from(leads)
      .where(and(live, gte(leads.createdAt, a), lt(leads.createdAt, b))).groupBy(sql`1`);
  const [newLeads, prevNewLeads] = await Promise.all([newBy(from, to), newBy(prevFrom, from)]);

  // speed to first contact for this week's new leads
  const [speed] = await tx
    .select({
      contacted: sql<number>`count(*) filter (where ${leads.contactedAt} is not null)::int`,
      medianHours: sql<number | null>`round((percentile_cont(0.5) within group (order by extract(epoch from (${leads.contactedAt} - ${leads.createdAt})) / 3600))::numeric, 1)::float`,
    })
    .from(leads)
    .where(and(live, gte(leads.createdAt, from), lt(leads.createdAt, to)));

  const statusMoves = (a: Date, b: Date) =>
    tx.select({ status: leadEvents.newValue, n }).from(leadEvents)
      .where(and(eq(leadEvents.field, "status"), gte(leadEvents.at, a), lt(leadEvents.at, b))).groupBy(leadEvents.newValue);
  const [moves, prevMoves] = await Promise.all([statusMoves(from, to), statusMoves(prevFrom, from)]);

  // Goodshuffle stage changes this week (quote sent / signed / lost), and the contract value of new signings
  const gs = await tx.select({ stage: leadEvents.newValue, n }).from(leadEvents)
    .where(and(eq(leadEvents.field, "goodshuffleStatus"), gte(leadEvents.at, from), lt(leadEvents.at, to))).groupBy(leadEvents.newValue);
  const [signedValue] = await tx
    .select({ total: sql<number>`coalesce(sum(${financeContracts.total}), 0)::float`, contracts: n })
    .from(financeContracts)
    .where(sql`${financeContracts.leadId} in (select ${leadEvents.leadId} from ${leadEvents} where ${leadEvents.field} = 'goodshuffleStatus'
      and ${leadEvents.newValue} in ('signed','action_needed') and ${leadEvents.at} >= ${from.toISOString()}::timestamptz and ${leadEvents.at} < ${to.toISOString()}::timestamptz)`);

  const lostReasons = await tx.select({ reason: sql<string>`coalesce(${leads.lostReason}::text, 'not given')`, n }).from(leads)
    .where(and(live, eq(leads.status, "lost"), gte(leads.lostAt, from), lt(leads.lostAt, to))).groupBy(sql`1`);

  // consultations (Setmore): held this week, and booked for next week
  const consult = (a: Date, b: Date) =>
    tx.select({ n }).from(appointments).where(and(eq(appointments.status, "confirmed"), gte(appointments.startsAt, a), lt(appointments.startsAt, b)));
  const [[held], [nextWeek]] = await Promise.all([consult(from, to), consult(to, startOfDayInTz(addDaysToDate(weekStart, 14)))]);

  // team activity logged this week (calls, emails, texts, meetings), sent vs received
  const activity = await tx
    .select({ type: leadEvents.type, direction: sql<string>`coalesce(${leadEvents.payload}->>'direction', 'outbound')`, n })
    .from(leadEvents)
    .where(and(sql`${leadEvents.type} in ('call_logged','email_logged','text_logged','meeting_logged')`, gte(leadEvents.at, from), lt(leadEvents.at, to)))
    .groupBy(leadEvents.type, sql`2`);

  // where things stand now
  const pipeline = await tx.select({ status: leads.status, n }).from(leads)
    .where(and(live, sql`${leads.status} not in ('won','lost','unqualified','not_reachable')`)).groupBy(leads.status);
  const [overdue] = await tx.select({ n }).from(followUps).innerJoin(leads, eq(leads.id, followUps.leadId))
    .where(and(isNull(followUps.doneAt), lt(followUps.dueAt, now), live));

  const sumN = (rows: { n: number }[]) => rows.reduce((a, r) => a + r.n, 0);
  return {
    week: { start: weekStart, end: addDaysToDate(weekStart, 6), timezone: "America/Toronto" },
    newLeads: { total: sumN(newLeads), previousWeek: sumN(prevNewLeads), byChannel: Object.fromEntries(newLeads.map((r) => [r.channel, r.n])) },
    firstContact: { contacted: speed.contacted, ofNew: sumN(newLeads), medianHours: speed.medianHours },
    statusChanges: { thisWeek: Object.fromEntries(moves.map((r) => [r.status ?? "?", r.n])), previousWeek: Object.fromEntries(prevMoves.map((r) => [r.status ?? "?", r.n])) },
    goodshuffle: { stageChanges: Object.fromEntries(gs.map((r) => [r.stage ?? "?", r.n])), newlySignedContracts: signedValue.contracts, newlySignedValue: Math.round(signedValue.total) },
    lostReasons: Object.fromEntries(lostReasons.map((r) => [r.reason, r.n])),
    consultations: { heldThisWeek: held.n, bookedNextWeek: nextWeek.n },
    activity: activity.map((r) => ({ kind: r.type.replace("_logged", ""), direction: r.direction, n: r.n })),
    now: { openPipeline: Object.fromEntries(pipeline.map((r) => [r.status, r.n])), overdueFollowUps: overdue.n },
  };
}
