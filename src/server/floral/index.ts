import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Ctx, Tx } from "@/db/client";
import { financeContracts, floralEventNotes, floralFlowers, floralLines, floralOrdered, floralRecipes, opsEvents } from "@/db/schema";
import { audit } from "@/server/audit";
import { FLOWERS, RECIPES } from "@/lib/floral-defaults";
import { linesCost, orderByDates, orderSheet, planInvoiceLines, stemTotals, type Recipe, type Stems } from "@/lib/floral";
import type { z } from "zod";
import type { invoiceSyncSchema } from "@/lib/floral";
import { addDaysToDate } from "@/lib/dates";

/** First use: load the starter catalog and recipes (from the 2026 florist sheets). Never overwrites anything already there. */
export async function ensureFloralLibrary(tx: Tx, ctx: Ctx) {
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(floralRecipes);
  if (n > 0) return false;
  await tx.insert(floralFlowers).values(FLOWERS.map((f) => ({ orgId: ctx.orgId, ...f }))).onConflictDoNothing();
  await tx
    .insert(floralRecipes)
    .values(RECIPES.map((r) => ({ orgId: ctx.orgId, name: r.name, category: r.category, description: r.description, match: r.match.map((g) => g.join("|")), priority: r.priority ?? 0, perFoot: !!r.perFoot, stems: r.stems })))
    .onConflictDoNothing();
  return true;
}

export async function loadRecipes(tx: Tx): Promise<(Recipe & { category: string; description: string | null })[]> {
  const rows = await tx.select().from(floralRecipes).orderBy(asc(floralRecipes.category), asc(floralRecipes.name));
  return rows.map((r) => ({ id: r.id, name: r.name, category: r.category, description: r.description, match: r.match, priority: r.priority, perFoot: r.perFoot, stems: r.stems, active: r.active }));
}

/** Weeks (Monday to Sunday) from `from` with events that have florist lines, for the Floral home. */
export async function floralWeeks(tx: Tx, from: string, to: string) {
  const rows = await tx.execute<{ week: string; events: number; lines: number; needs_recipe: number; edited: number }>(sql`
    select to_char(date_trunc('week', e.event_date::timestamp), 'YYYY-MM-DD') as week,
           count(distinct e.id)::int as events,
           count(l.id) filter (where l.removed_at is null)::int as lines,
           count(l.id) filter (where l.removed_at is null and l.recipe_id is null and l.stems = '{}'::jsonb)::int as needs_recipe,
           count(l.id) filter (where l.removed_at is null and (l.edited or l.source = 'team'))::int as edited
    from ops_events e join floral_lines l on l.event_id = e.id
    where e.event_date between ${from} and ${to} and e.gone_at is null
    group by 1 order by 1`);
  return [...rows];
}

/** One week's florist sheets and stem order (the "Orders Master" + "Order" tabs). */
export async function floralWeek(tx: Tx, weekStart: string) {
  const end = addDaysToDate(weekStart, 6);
  const events = await tx
    .select({ id: opsEvents.id, name: opsEvents.name, client: opsEvents.client, venue: opsEvents.venue, eventDate: opsEvents.eventDate, project: opsEvents.project })
    .from(opsEvents)
    .where(and(gte(opsEvents.eventDate, weekStart), lte(opsEvents.eventDate, end), isNull(opsEvents.goneAt)))
    .orderBy(asc(opsEvents.eventDate), asc(opsEvents.name));
  const ids = events.map((e) => e.id);
  const [lines, catalog, ordered, recipes] = await Promise.all([
    ids.length ? tx.select().from(floralLines).where(inArray(floralLines.eventId, ids)).orderBy(asc(floralLines.createdAt)) : Promise.resolve([] as (typeof floralLines.$inferSelect)[]),
    tx.select().from(floralFlowers).where(eq(floralFlowers.active, true)).orderBy(asc(floralFlowers.name)),
    tx.select().from(floralOrdered).where(eq(floralOrdered.weekStart, weekStart)),
    loadRecipes(tx),
  ]);
  const notes = ids.length ? await tx.select().from(floralEventNotes).where(inArray(floralEventNotes.eventId, ids)) : [];
  const notesBy = new Map(notes.map((n) => [n.eventId, n]));
  const totals: Stems = stemTotals(lines);
  const prices = new Map(catalog.map((c) => [c.name, c.costPerUnit ?? null]));
  // contract totals (Goodshuffle project) for floral cost share; RLS shows them only to people with Finance access
  const projects = events.map((e) => e.project);
  const contracts = projects.length ? await tx.select({ project: financeContracts.project, total: financeContracts.total }).from(financeContracts).where(inArray(financeContracts.project, projects)) : [];
  const contractBy = new Map(contracts.map((c) => [c.project, c.total]));
  const withLines = events.map((e) => ({ ...e, lines: lines.filter((l) => l.eventId === e.id) })).filter((e) => e.lines.length);
  const order = orderByDates(withLines, new Map(catalog.map((c) => [c.name, c.leadDays])));
  const week = linesCost(lines, prices);
  return {
    weekStart,
    end,
    cost: week,
    orderBy: order.week,
    orderByFlower: Object.fromEntries(order.byFlower),
    events: withLines.map((e) => ({ ...e, cost: linesCost(e.lines, prices), contractTotal: contractBy.get(e.project) ?? null, invoice: notesBy.get(e.id) ?? null })),
    eventsWithout: events.filter((e) => !lines.some((l) => l.eventId === e.id)).length,
    totals,
    sheet: orderSheet(totals, catalog.map((c) => ({ name: c.name, supplier: c.supplier, packSize: c.packSize, unit: c.unit })), ordered).map((r) => ({ ...r, unitCost: prices.get(r.flower) ?? null, orderBy: order.byFlower.get(r.flower) ?? null })),
    catalog,
    recipes,
  };
}

/**
 * Florist sheets from the invoices folder (the source Sameer chose): each invoice is matched to its event by Goodshuffle project
 * number; fresh pieces become lines, the invoice Notes are kept for the florist, and team edits are never changed.
 */
export async function applyInvoiceSync(tx: Tx, ctx: Ctx, payload: z.infer<typeof invoiceSyncSchema>) {
  await ensureFloralLibrary(tx, ctx);
  const recipes = await loadRecipes(tx);
  const catalog = (await tx.select({ name: floralFlowers.name }).from(floralFlowers)).map((f) => f.name);
  const projects = [...new Set(payload.invoices.map((i) => i.project))];
  const events = projects.length ? await tx.select({ id: opsEvents.id, project: opsEvents.project }).from(opsEvents).where(and(inArray(opsEvents.project, projects), isNull(opsEvents.goneAt))) : [];
  const eventBy = new Map(events.map((e) => [e.project, e.id]));
  const r = { invoices: payload.invoices.length, matched: 0, unmatched: [] as string[], created: 0, updated: 0, flagged: 0, replacedDrafts: 0, newFlowers: [] as string[] };
  for (const inv of payload.invoices) {
    const eventId = eventBy.get(inv.project);
    if (!eventId) { r.unmatched.push(inv.project); continue; }
    r.matched++;
    await tx.insert(floralEventNotes).values({ eventId, orgId: ctx.orgId, notes: inv.notes ?? null, sourceFile: inv.file, invoiceDate: inv.invoiceDate ?? null })
      .onConflictDoUpdate({ target: floralEventNotes.eventId, set: { notes: inv.notes ?? null, sourceFile: inv.file, invoiceDate: inv.invoiceDate ?? null, syncedAt: new Date() } });
    const lines = await tx.select().from(floralLines).where(eq(floralLines.eventId, eventId));
    const plan = planInvoiceLines(inv.pieces, lines, recipes, catalog);
    // flowers the invoice names that aren't in the list yet: add them so the team can set supplier, pack and price
    const fresh = [...new Set([...plan.create, ...plan.update].flatMap((l) => Object.keys(l.stems)))].filter((n) => !catalog.includes(n));
    if (fresh.length) {
      await tx.insert(floralFlowers).values(fresh.map((name) => ({ orgId: ctx.orgId, name, supplier: null, packSize: 10 }))).onConflictDoNothing();
      catalog.push(...fresh);
      r.newFlowers.push(...fresh);
    }
    if (plan.dropLegacy.length) await tx.delete(floralLines).where(inArray(floralLines.id, plan.dropLegacy));
    if (plan.create.length) await tx.insert(floralLines).values(plan.create.map((c) => ({ ...c, orgId: ctx.orgId, eventId, source: "invoice" }))).onConflictDoNothing();
    for (const u of plan.update) await tx.update(floralLines).set({ name: u.name, area: u.area, quantity: u.quantity, recipeId: u.recipeId, stems: u.stems, instructions: u.instructions, ...(u.restore ? { removedAt: null } : {}), updatedAt: new Date() }).where(eq(floralLines.id, u.id));
    if (plan.flagRemoved.length) await tx.update(floralLines).set({ removedAt: new Date() }).where(inArray(floralLines.id, plan.flagRemoved));
    r.created += plan.create.length; r.updated += plan.update.length; r.flagged += plan.flagRemoved.length; r.replacedDrafts += plan.dropLegacy.length;
  }
  await audit(tx, ctx, "floral.invoice_sync", null, { ...r, unmatched: r.unmatched.length });
  return r;
}
