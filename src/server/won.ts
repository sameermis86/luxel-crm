import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Ctx, Tx } from "@/db/client";
import { leadEvents, leads, orderBook, orderBookSyncs, type Status } from "@/db/schema";
import { updateLead } from "@/server/leads/service";
import { getSettings } from "@/server/settings";
import { wonPlan, type WonCandidate } from "@/lib/won";
import { dateInTz } from "@/lib/dates";

export interface WonCheck {
  at: string;
  won: string[];
  /** Won by a sync, not on the list: an owner checks and moves them back (Bookings page) */
  notOnList: { leadId: string; recordId: string; to: Status }[];
  lostOnList: string[];
  unmatched: number;
  errors: { recordId: string; error: string }[];
}

/**
 * Won follows the master order list: booked rows mark their lead Won (through updateLead, on the timeline).
 * Wons made by a sync whose client isn't on the list are recorded for an owner to move back (moveBackFromWon);
 * nothing is undone automatically. A person's Won (or one from the team's tracker import) is never listed.
 */
export async function reconcileWon(tx: Tx, ctx: Ctx, syncId?: string, now = new Date()): Promise<WonCheck> {
  const settings = await getSettings(tx, ctx.orgId);
  const rows = await tx.select({ id: orderBook.id, client: orderBook.client, eventDate: orderBook.eventDate, venue: orderBook.venue, invoiceNumber: orderBook.invoiceNumber }).from(orderBook);
  const pool = await tx
    .select({
      id: leads.id, recordId: leads.recordId, firstName: leads.firstName, lastName: leads.lastName, partnerName: leads.partnerName,
      emailNormalized: leads.emailNormalized, phoneE164: leads.phoneE164, eventDate: leads.eventDate, status: leads.status,
      goodshuffleProject: leads.goodshuffleProject, goodshuffleStatus: leads.goodshuffleStatus,
    })
    .from(leads)
    .where(and(isNull(leads.duplicateOfId), isNull(leads.archivedAt)));

  // who made each current Won: the latest status change to won, and whether the lead came from the team's tracker
  const wonIds = pool.filter((l) => l.status === "won").map((l) => l.id);
  const lastWin = new Map<string, { actorKind: string; oldValue: string | null }>();
  const tracker = new Set<string>();
  if (wonIds.length) {
    const evs = await tx
      .select({ leadId: leadEvents.leadId, actorKind: leadEvents.actorKind, oldValue: leadEvents.oldValue, at: leadEvents.at, seq: leadEvents.seq })
      .from(leadEvents)
      .where(and(inArray(leadEvents.leadId, wonIds), eq(leadEvents.field, "status"), eq(leadEvents.newValue, "won")))
      .orderBy(leadEvents.at, leadEvents.seq);
    for (const e of evs) lastWin.set(e.leadId, { actorKind: e.actorKind, oldValue: e.oldValue });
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
    for (const c of created) if (!lastWin.has(c.leadId)) lastWin.set(c.leadId, { actorKind: c.actorKind, oldValue: null });
  }
  const candidates: WonCandidate[] = pool.map((l) => {
    const w = lastWin.get(l.id);
    return { ...l, wonByPerson: w?.actorKind === "user" || (tracker.has(l.id) && (!w || w.actorKind === "import")), priorStatus: (w?.oldValue as Status | null) ?? null };
  });

  const plan = wonPlan(rows, candidates, dateInTz(now));
  const out: WonCheck = { at: now.toISOString(), won: [], notOnList: plan.notOnList, lostOnList: plan.lostOnList.map((x) => x.recordId), unmatched: plan.unmatched.length, errors: [] };
  for (const w of plan.win) {
    try {
      await tx.transaction((sp) => updateLead(sp, ctx, w.leadId, { status: "won" }, { now, settings, payload: { via: "order_list", invoiceNumber: w.row.invoiceNumber, orderListEventDate: w.row.eventDate } }));
      out.won.push(w.recordId);
    } catch (e) {
      out.errors.push({ recordId: w.recordId, error: (e as Error).message });
    }
  }
  if (syncId) await tx.update(orderBookSyncs).set({ wonCheck: out }).where(eq(orderBookSyncs.id, syncId));
  return out;
}

/**
 * An owner moves Wons that aren't on the order list back to their earlier stage (from the Bookings page list).
 * Only leads the last Won check listed and still Won; the page hides the rest, so the sync log stays as written.
 */
export async function moveBackFromWon(tx: Tx, ctx: Ctx, leadIds: string[], now = new Date()) {
  const [last] = await tx.select({ wonCheck: orderBookSyncs.wonCheck }).from(orderBookSyncs).orderBy(sql`${orderBookSyncs.createdAt} desc`).limit(1);
  const listed = new Map(((last?.wonCheck as WonCheck | null)?.notOnList ?? []).map((x) => [x.leadId, x]));
  const settings = await getSettings(tx, ctx.orgId);
  let moved = 0;
  for (const id of leadIds) {
    const x = listed.get(id);
    if (!x) continue;
    const [l] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, id));
    if (l?.status !== "won") continue;
    await updateLead(tx, ctx, id, { status: x.to }, { now, settings, payload: { via: "order_list_check", reason: "Not on the confirmed booked list (master order list)" } });
    moved++;
  }
  return moved;
}
