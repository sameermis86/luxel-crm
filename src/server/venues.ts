import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Ctx, Tx } from "@/db/client";
import { financeContracts, leads, opsEvents, venueMerges, venueNotes } from "@/db/schema";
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

/**
 * Venue keys after the team's manual merges: venueKey() groups spellings, venue_merges joins the rest
 * ("Paradise Banquet Hall" and "Paradise Convention Centre"). Merges can chain (A into B, B into C).
 */
export async function venueResolver(tx: Tx) {
  const merges = await tx.select().from(venueMerges);
  const into = new Map(merges.map((m) => [m.fromKey, m.intoKey]));
  const resolve = (k: string) => {
    let x = k;
    for (let i = 0; i < 20 && into.has(x); i++) x = into.get(x)!;
    return x;
  };
  const keyOf = (name: string | null | undefined) => {
    const k = venueKey(name);
    return k ? resolve(k) : null;
  };
  return { merges, resolve, keyOf };
}

/** Display name: the spelling used most among names that are this venue's own, else among all its names. */
function pickName(names: Map<string, { n: number; own: boolean }>) {
  const all = [...names.entries()];
  const own = all.filter(([, v]) => v.own);
  return (own.length ? own : all).sort((a, b) => b[1].n - a[1].n)[0]?.[0];
}

export interface VenueSummary { key: string; name: string; city: string | null; inquiries: number; won: number; lost: number; booked: number; nextEvent: string | null; lastEvent: string | null; hasNotes: boolean }

/** Every venue we've had an inquiry for, grouped by venueKey(). */
export async function venueList(tx: Tx, today: string): Promise<VenueSummary[]> {
  const rows = await venueLeads(tx);
  const { keyOf } = await venueResolver(tx);
  const notes = new Set((await tx.select({ key: venueNotes.key }).from(venueNotes)).map((n) => n.key));
  const m = new Map<string, VenueSummary & { names: Map<string, { n: number; own: boolean }> }>();
  for (const r of rows) {
    const k = keyOf(r.venueName);
    if (!k) continue;
    const v = m.get(k) ?? { key: k, name: r.venueName!, city: r.venueCity, inquiries: 0, won: 0, lost: 0, booked: 0, nextEvent: null, lastEvent: null, hasNotes: notes.has(k), names: new Map() };
    v.names.set(r.venueName!, { n: (v.names.get(r.venueName!)?.n ?? 0) + 1, own: venueKey(r.venueName) === k });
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
    .map(({ names, ...v }) => ({ ...v, name: pickName(names) ?? v.name }))
    .sort((a, b) => b.won - a.won || b.inquiries - a.inquiries);
}

/**
 * One venue: its leads, Ops events there, the team's notes, and the venues merged into it. A key that was merged
 * away returns the venue it now belongs to (callers redirect when `key` differs from the one asked for).
 */
export async function venueDetail(tx: Tx, asked: string) {
  const { merges, resolve, keyOf } = await venueResolver(tx);
  const key = resolve(asked);
  const all = await venueLeads(tx);
  const list = all.filter((r) => keyOf(r.venueName) === key).sort((a, b) => (b.eventDate ?? "").localeCompare(a.eventDate ?? ""));
  const [note] = await tx.select().from(venueNotes).where(eq(venueNotes.key, key));
  const ops = (await tx.select({ id: opsEvents.id, name: opsEvents.name, venue: opsEvents.venue, eventDate: opsEvents.eventDate, notesInternal: opsEvents.notesInternal }).from(opsEvents).where(isNull(opsEvents.goneAt))).filter(
    (o) => keyOf(o.venue) === key,
  );
  if (!list.length && !note && !ops.length) return null;
  const names = new Map<string, { n: number; own: boolean }>();
  for (const r of list) names.set(r.venueName!, { n: (names.get(r.venueName!)?.n ?? 0) + 1, own: venueKey(r.venueName) === key });
  const name = note?.name ?? pickName(names) ?? ops[0]?.venue ?? key;
  const merged = merges
    .filter((m) => m.fromKey !== key && resolve(m.fromKey) === key)
    .map((m) => ({ key: m.fromKey, name: m.fromName, at: m.mergedAt, direct: m.intoKey === key }));
  return { key, name, leads: list, note: note ?? null, ops: ops.sort((a, b) => b.eventDate.localeCompare(a.eventDate)), merged };
}

/**
 * Merge venue `from` into venue `into` (both venue keys). Nothing on the leads changes: the merge only groups
 * them, and undoing it splits them again. The team's notes move over when the target has none.
 */
export async function mergeVenues(tx: Tx, ctx: Ctx, input: { from: string; into: string }, now = new Date()) {
  const { resolve } = await venueResolver(tx);
  if (resolve(input.from) !== input.from) throw new VenueMergeError("That venue is already merged into another one");
  const into = resolve(input.into);
  if (into === input.from) throw new VenueMergeError("Pick a different venue");
  const from = await venueDetail(tx, input.from);
  const target = await venueDetail(tx, into);
  if (!from || !target) throw new VenueMergeError("Venue not found");
  await tx.insert(venueMerges).values({ orgId: ctx.orgId, fromKey: input.from, intoKey: into, fromName: from.name, mergedBy: ctx.userId, mergedAt: now });
  if (from.note && !target.note) {
    const { key: _k, orgId: _o, ...rest } = from.note;
    await tx.insert(venueNotes).values({ ...rest, orgId: ctx.orgId, key: into, name: target.name, updatedBy: ctx.userId, updatedAt: now });
  }
  await audit(tx, ctx, "venue.merged", into, { from: input.from, fromName: from.name, into, intoName: target.name });
  return { into };
}

/** Undo a merge: the venue gets its own page again (with anything that had been merged into it). */
export async function unmergeVenue(tx: Tx, ctx: Ctx, fromKey: string) {
  const gone = await tx.delete(venueMerges).where(eq(venueMerges.fromKey, fromKey)).returning();
  if (!gone.length) throw new VenueMergeError("That venue isn't merged");
  await audit(tx, ctx, "venue.unmerged", gone[0].intoKey, { from: fromKey, fromName: gone[0].fromName, into: gone[0].intoKey });
}

export class VenueMergeError extends Error {}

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
