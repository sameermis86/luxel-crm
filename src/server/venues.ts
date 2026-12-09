import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Ctx, Tx } from "@/db/client";
import { financeContracts, leads, opsEvents, venueNotes } from "@/db/schema";
import { venueKey } from "@/lib/playbook";
import { audit } from "./audit";

const live = and(isNull(leads.duplicateOfId), isNull(leads.archivedAt));

async function venueLeads(tx: Tx) {
  return tx
    .select({
      id: leads.id, recordId: leads.recordId, firstName: leads.firstName, lastName: leads.lastName, venueName: leads.venueName, venueCity: leads.venueCity,
      eventDate: leads.eventDate, status: leads.status, source: leads.source, sourceDetail: leads.sourceDetail, createdAt: leads.createdAt,
      value: sql<number | null>`coalesce(${financeContracts.total}, ${leads.quoteValue}, ${leads.estimateTotal})::float`,
    })
    .from(leads)
    .leftJoin(financeContracts, eq(financeContracts.leadId, leads.id))
    .where(and(live, isNotNull(leads.venueName)));
}

export interface VenueSummary { key: string; name: string; city: string | null; inquiries: number; won: number; lost: number; booked: number; nextEvent: string | null; lastEvent: string | null; hasNotes: boolean }

/** Every venue we've had an inquiry for, grouped by venueKey(). */
export async function venueList(tx: Tx, today: string): Promise<VenueSummary[]> {
  const rows = await venueLeads(tx);
  const notes = new Set((await tx.select({ key: venueNotes.key }).from(venueNotes)).map((n) => n.key));
  const m = new Map<string, VenueSummary & { names: Map<string, number> }>();
  for (const r of rows) {
    const k = venueKey(r.venueName);
    if (!k) continue;
    const v = m.get(k) ?? { key: k, name: r.venueName!, city: r.venueCity, inquiries: 0, won: 0, lost: 0, booked: 0, nextEvent: null, lastEvent: null, hasNotes: notes.has(k), names: new Map() };
    v.names.set(r.venueName!, (v.names.get(r.venueName!) ?? 0) + 1);
    v.inquiries++;
    if (r.status === "won") {
      v.won++;
      v.booked += r.value ?? 0;
      if (r.eventDate && r.eventDate >= today && (!v.nextEvent || r.eventDate < v.nextEvent)) v.nextEvent = r.eventDate;
      if (r.eventDate && r.eventDate < today && (!v.lastEvent || r.eventDate > v.lastEvent)) v.lastEvent = r.eventDate;
    }
    if (r.status === "lost") v.lost++;
    v.city ??= r.venueCity;
    m.set(k, v);
  }
  // display name: the spelling used most
  return [...m.values()]
    .map(({ names, ...v }) => ({ ...v, name: [...names.entries()].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.won - a.won || b.inquiries - a.inquiries);
}

/** One venue: its leads, Ops events there, and the team's notes. */
export async function venueDetail(tx: Tx, key: string) {
  const all = await venueLeads(tx);
  const list = all.filter((r) => venueKey(r.venueName) === key).sort((a, b) => (b.eventDate ?? "").localeCompare(a.eventDate ?? ""));
  const [note] = await tx.select().from(venueNotes).where(eq(venueNotes.key, key));
  const ops = (await tx.select({ id: opsEvents.id, name: opsEvents.name, venue: opsEvents.venue, eventDate: opsEvents.eventDate, notesInternal: opsEvents.notesInternal }).from(opsEvents).where(isNull(opsEvents.goneAt))).filter(
    (o) => venueKey(o.venue) === key,
  );
  if (!list.length && !note && !ops.length) return null;
  const names = new Map<string, number>();
  for (const r of list) names.set(r.venueName!, (names.get(r.venueName!) ?? 0) + 1);
  const name = note?.name ?? [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ops[0]?.venue ?? key;
  return { key, name, leads: list, note: note ?? null, ops: ops.sort((a, b) => b.eventDate.localeCompare(a.eventDate)) };
}

export async function saveVenueNotes(tx: Tx, ctx: Ctx, input: { key: string; name: string; address: string | null; contact: string | null; loadIn: string | null; notes: string | null }, now = new Date()) {
  const vals = { name: input.name, address: input.address, contact: input.contact, loadIn: input.loadIn, notes: input.notes, updatedBy: ctx.userId, updatedAt: now };
  await tx.insert(venueNotes).values({ orgId: ctx.orgId, key: input.key, ...vals }).onConflictDoUpdate({ target: [venueNotes.orgId, venueNotes.key], set: vals });
  await audit(tx, ctx, "venue.notes_saved", input.key, {});
}

/**
 * Referral partners: leads that came by referral / venue partner / wedding show, grouped by who referred them
 * (the lead's source detail), plus the planners & partners the team marked.
 */
export async function partnerList(tx: Tx) {
  const rows = await tx
    .select({ source: leads.source, detail: leads.sourceDetail, status: leads.status, createdAt: leads.createdAt, value: sql<number | null>`coalesce(${financeContracts.total}, ${leads.quoteValue})::float` })
    .from(leads)
    .leftJoin(financeContracts, eq(financeContracts.leadId, leads.id))
    .where(and(live, sql`${leads.source} in ('referral', 'venue_partner', 'wedding_show')`));
  const m = new Map<string, { name: string; source: string; inquiries: number; won: number; booked: number; last: Date }>();
  for (const r of rows) {
    const name = r.detail?.trim() || "Not named";
    const k = `${r.source}|${name.toLowerCase()}`;
    const p = m.get(k) ?? { name, source: r.source, inquiries: 0, won: 0, booked: 0, last: r.createdAt };
    p.inquiries++;
    if (r.status === "won") { p.won++; p.booked += r.value ?? 0; }
    if (r.createdAt > p.last) p.last = r.createdAt;
    m.set(k, p);
  }
  return [...m.values()].sort((a, b) => b.won - a.won || b.inquiries - a.inquiries);
}
