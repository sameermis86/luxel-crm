import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Ctx, Tx } from "@/db/client";
import { financeContracts, floralFlowers, floralLines, floralOrdered, floralRecipes, opsEvents, opsItems } from "@/db/schema";
import { audit } from "@/server/audit";
import { FLOWERS, RECIPES } from "@/lib/floral-defaults";
import { linesCost, orderByDates, orderSheet, planFloralLines, stemTotals, type Recipe, type Stems } from "@/lib/floral";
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

/**
 * Bring florist sheets in line with Goodshuffle for events from `from` to `to`: new fresh-flower lines become drafts from the
 * recipe library; unedited drafts follow changes; removed Goodshuffle lines are flagged. The team's edits and lines are kept.
 */
export async function generateFloralLines(tx: Tx, ctx: Ctx, from: string, to: string) {
  await ensureFloralLibrary(tx, ctx);
  const events = await tx.select({ id: opsEvents.id }).from(opsEvents).where(and(gte(opsEvents.eventDate, from), lte(opsEvents.eventDate, to), isNull(opsEvents.goneAt)));
  if (!events.length) return { events: 0, created: 0, updated: 0, flagged: 0, unmatched: 0 };
  const ids = events.map((e) => e.id);
  const [items, lines, recipes] = await Promise.all([
    tx.select({ id: opsItems.id, eventId: opsItems.eventId, area: opsItems.area, name: opsItems.name, qty: opsItems.qty, removedAt: opsItems.removedAt }).from(opsItems).where(and(inArray(opsItems.eventId, ids), eq(opsItems.fromGs, true))),
    tx.select().from(floralLines).where(inArray(floralLines.eventId, ids)),
    loadRecipes(tx),
  ]);
  const plan = planFloralLines(items, lines, recipes);
  if (plan.create.length) await tx.insert(floralLines).values(plan.create.map((c) => ({ ...c, orgId: ctx.orgId, source: "auto" }))).onConflictDoNothing();
  for (const u of plan.update) await tx.update(floralLines).set({ quantity: u.quantity, recipeId: u.recipeId, stems: u.stems, updatedAt: new Date() }).where(eq(floralLines.id, u.id));
  if (plan.flagRemoved.length) await tx.update(floralLines).set({ removedAt: new Date() }).where(inArray(floralLines.id, plan.flagRemoved));
  const r = { events: events.length, created: plan.create.length, updated: plan.update.length, flagged: plan.flagRemoved.length, unmatched: plan.unmatched.length };
  if (r.created || r.updated || r.flagged) await audit(tx, ctx, "floral.generate", `${from}..${to}`, r);
  return r;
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
    events: withLines.map((e) => ({ ...e, cost: linesCost(e.lines, prices), contractTotal: contractBy.get(e.project) ?? null })),
    eventsWithout: events.filter((e) => !lines.some((l) => l.eventId === e.id)).length,
    totals,
    sheet: orderSheet(totals, catalog.map((c) => ({ name: c.name, supplier: c.supplier, packSize: c.packSize, unit: c.unit })), ordered).map((r) => ({ ...r, unitCost: prices.get(r.flower) ?? null, orderBy: order.byFlower.get(r.flower) ?? null })),
    catalog,
    recipes,
  };
}
