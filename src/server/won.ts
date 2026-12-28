import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Ctx, Tx } from "@/db/client";
import { appointments, leadEvents, leads, orderBook, orderBookSyncs, users, type Status } from "@/db/schema";
import { statusForNewLead } from "@/lib/setmore";
import { updateLead } from "@/server/leads/service";
import { getSettings } from "@/server/settings";
import { likelyRow, wonPlan, type WonCandidate } from "@/lib/won";
import { dateInTz } from "@/lib/dates";

export interface WonCheck {
  at: string;
  won: string[];
  /** Wons a sync made that aren't on the list, moved back */
  movedBack: { recordId: string; to: Status }[];
  lostOnList: string[];
  unmatched: number;
  errors: { recordId: string; error: string }[];
}

/**
 * Won comes from the order list file or a person. Booked rows mark their lead Won; Wons a sync made that the list
 * doesn't show go back: Setmore meetings to the stage their meetings show, Goodshuffle ones to Proposal sent.
 * A person's Won is never touched. All through updateLead, on the timeline.
 */
export async function reconcileWon(tx: Tx, ctx: Ctx, syncId?: string, now = new Date(), opts: { allDates?: boolean; includeLost?: boolean } = {}): Promise<WonCheck> {
  const settings = await getSettings(tx, ctx.orgId);
  const rows = await tx.select({ id: orderBook.id, client: orderBook.client, eventDate: orderBook.eventDate, venue: orderBook.venue, invoiceNumber: orderBook.invoiceNumber }).from(orderBook);
  const pool = await tx
    .select({
      id: leads.id, recordId: leads.recordId, firstName: leads.firstName, lastName: leads.lastName, partnerName: leads.partnerName,
      emailNormalized: leads.emailNormalized, phoneE164: leads.phoneE164, eventDate: leads.eventDate, status: leads.status,
      goodshuffleProject: leads.goodshuffleProject, goodshuffleStatus: leads.goodshuffleStatus, sourceDetail: leads.sourceDetail,
    })
    .from(leads)
    .where(and(isNull(leads.duplicateOfId), isNull(leads.archivedAt)));

  // who made each current Won: the latest status change to won, and whether the lead came from the team's tracker
  const wonIds = pool.filter((l) => l.status === "won").map((l) => l.id);
  const lastWin = new Map<string, { actorKind: string; oldValue: string | null; via: string | null; created?: boolean }>();
  const tracker = new Set<string>();
  if (wonIds.length) {
    const evs = await tx
      .select({ leadId: leadEvents.leadId, actorKind: leadEvents.actorKind, oldValue: leadEvents.oldValue, via: sql<string | null>`${leadEvents.payload}->>'via'`, at: leadEvents.at, seq: leadEvents.seq })
      .from(leadEvents)
      .where(and(inArray(leadEvents.leadId, wonIds), eq(leadEvents.field, "status"), eq(leadEvents.newValue, "won")))
      .orderBy(leadEvents.at, leadEvents.seq);
    for (const e of evs) lastWin.set(e.leadId, { actorKind: e.actorKind, oldValue: e.oldValue, via: e.via });
    const imp = await tx
      .select({ leadId: leadEvents.leadId })
      .from(leadEvents)
      .where(and(inArray(leadEvents.leadId, wonIds), eq(leadEvents.type, "imported"), sql`${leadEvents.payload} ? 'importBatchId'`));
    for (const r of imp) tracker.add(r.leadId);
    // created straight in Won (no status change): who created it decides
    const noChange = wonIds.filter((id) => !lastWin.has(id));
    const created = !noChange.length ? [] : await tx
      .select({ leadId: leadEvents.leadId, actorKind: leadEvents.actorKind })
      .from(leadEvents)
      .where(and(inArray(leadEvents.leadId, noChange), inArray(leadEvents.type, ["created", "imported"])));
    for (const c of created) if (!lastWin.has(c.leadId)) lastWin.set(c.leadId, { actorKind: c.actorKind, oldValue: null, via: null, created: true });
  }
  const candidates: WonCandidate[] = pool.map((l) => {
    const w = lastWin.get(l.id);
    const wonByPerson = w?.actorKind === "user" || (tracker.has(l.id) && (!w || w.actorKind === "import"));
    const wonBySetmore = w?.via === "setmore" || (!!w?.created && l.sourceDetail === "Setmore booking");
    return { ...l, wonByPerson, wonBySetmore, priorStatus: (w?.oldValue as Status | null) ?? null };
  });

  const plan = wonPlan(rows, candidates, dateInTz(now), opts);
  const out: WonCheck = { at: now.toISOString(), won: [], movedBack: [], lostOnList: plan.lostOnList.map((x) => x.recordId), unmatched: plan.unmatched.length, errors: [] };
  for (const w of plan.win) {
    try {
      const payload = { via: "order_list", invoiceNumber: w.row.invoiceNumber, orderListEventDate: w.row.eventDate, ...(opts.allDates ? { cleanUp: true } : {}) };
      await tx.transaction(async (sp) => {
        // Lost can't go straight to Won: reopen to Proposal sent first (both steps on the timeline)
        if (w.from === "lost") await updateLead(sp, ctx, w.leadId, { status: "proposal_sent" }, { now, settings, payload: { ...payload, reason: "On the order list: reopened to mark Won" } });
        await updateLead(sp, ctx, w.leadId, { status: "won" }, { now, settings, payload });
      });
      out.won.push(w.recordId);
    } catch (e) {
      out.errors.push({ recordId: w.recordId, error: (e as Error).message });
    }
  }
  for (const m of plan.syncWins) {
    try {
      let target: Status = "proposal_sent";
      if (m.bySetmore) {
        const list = await tx.select().from(appointments).where(eq(appointments.leadId, m.leadId));
        const to = statusForNewLead(list, now, settings.setmore) ?? "consult_held";
        target = to === "proposal_sent" || to === "consult_held" || to === "consult_scheduled" ? to : "consult_held";
      }
      await tx.transaction((sp) => updateLead(sp, ctx, m.leadId, { status: target }, { now, settings, payload: { via: "won_check", reason: "Not on the order list (NEW_Luxel Orders 2026): Won comes from the order list or a person" } }));
      out.movedBack.push({ recordId: m.recordId, to: target });
    } catch (e) {
      out.errors.push({ recordId: m.recordId, error: (e as Error).message });
    }
  }
  if (syncId) await tx.update(orderBookSyncs).set({ wonCheck: out }).where(eq(orderBookSyncs.id, syncId));
  return out;
}

/** The latest move to Won for one lead (or its creation event when it was created as Won), for `wonReason`. */
export async function lastWonEvent(tx: Tx, leadId: string) {
  const [e] = await tx
    .select({ actorKind: leadEvents.actorKind, actorName: users.name, via: sql<string | null>`${leadEvents.payload}->>'via'`, match: sql<string | null>`${leadEvents.payload}->>'match'`, title: sql<string | null>`${leadEvents.payload}->>'title'` })
    .from(leadEvents)
    .leftJoin(users, eq(users.id, leadEvents.actorId))
    .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.field, "status"), eq(leadEvents.newValue, "won")))
    .orderBy(sql`${leadEvents.at} desc, ${leadEvents.seq} desc`)
    .limit(1);
  if (e) return { ...e, created: false };
  const [c] = await tx
    .select({ actorKind: leadEvents.actorKind, actorName: users.name, via: sql<string | null>`${leadEvents.payload}->>'via'` })
    .from(leadEvents)
    .leftJoin(users, eq(users.id, leadEvents.actorId))
    .where(and(eq(leadEvents.leadId, leadId), inArray(leadEvents.type, ["created", "imported"])))
    .limit(1);
  return c ? { ...c, created: true } : null;
}

/**
 * Leads the Won check moved back that are still not Won, with the order list names booked within a day of their event,
 * so a person can spot a client written differently on the sheet (and mark them Won from the lead).
 */
export async function movedBackForReview(tx: Tx) {
  const rows = await tx
    .select({ id: leads.id, recordId: leads.recordId, firstName: leads.firstName, lastName: leads.lastName, partnerName: leads.partnerName, eventDate: leads.eventDate, status: leads.status })
    .from(leads)
    .where(and(
      isNull(leads.duplicateOfId), isNull(leads.archivedAt), sql`${leads.status} <> 'won'`,
      sql`exists (select 1 from lead_events e where e.lead_id = ${leads.id} and e.field = 'status' and e.payload->>'via' = 'won_check')`,
    ))
    .orderBy(leads.eventDate);
  const book = await tx.select({ client: orderBook.client, eventDate: orderBook.eventDate }).from(orderBook);
  const near = (d: string | null) => {
    if (!d) return [];
    const t = Date.parse(d + "T12:00:00Z");
    return book.filter((b) => Math.abs(Date.parse(b.eventDate + "T12:00:00Z") - t) <= 86_400_000).map((b) => b.client).filter((c): c is string => !!c);
  };
  return rows.map((r) => ({ ...r, nearby: near(r.eventDate), likely: likelyRow(r, book) }));
}
