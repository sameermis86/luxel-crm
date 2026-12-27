"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { withCtx } from "@/db/client";
import { floralFlowers, floralLines, floralOrdered, floralRecipes, opsEvents } from "@/db/schema";
import { requireSession, ctxFor, authorize, ForbiddenError } from "@/server/auth";
import { generateFloralLines } from "@/server/floral";
import { parseStems, swapFlower } from "@/lib/floral";
import { addDaysToDate, dateInTz } from "@/lib/dates";
import { audit } from "@/server/audit";

export type R<T = unknown> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<R<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Invalid input" };
    if (e instanceof Error && e.message.startsWith("Check ")) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Couldn't save. Please try again." };
  }
}

const id = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const qty = z.coerce.number().min(0).max(100_000);

function stemsFrom(text: string) {
  const { stems, errors } = parseStems(text);
  if (errors.length) throw new Error(`Check these stems: ${errors.join(", ")} (write like "7 Playa Blanca rose, 1/3 Eucalyptus")`);
  return stems;
}

/** Build or refresh draft florist lines from Goodshuffle now (the scheduled sync does this too). */
export async function generateNowAction(): Promise<R<{ created: number; updated: number; flagged: number; unmatched: number }>> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:write");
    const ctx = ctxFor(session);
    const today = dateInTz(new Date());
    return withCtx(ctx, (tx) => generateFloralLines(tx, ctx, today, addDaysToDate(today, 730)));
  });
  revalidatePath("/floral", "layout");
  return res;
}

const lineSchema = z.object({ quantity: qty, recipeId: z.string().uuid().or(z.literal("")).optional(), stems: z.string().max(2000).optional(), instructions: z.string().max(2000).optional(), name: z.string().trim().min(1).max(200).optional() });

/** Edit a florist line. Any edit makes the line the team's: regeneration won't change it again. */
export async function saveLineAction(lineId: string, _prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:write");
    const v = lineSchema.parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    await withCtx(ctx, async (tx) => {
      const [line] = await tx.select().from(floralLines).where(eq(floralLines.id, id.parse(lineId)));
      if (!line) throw new ForbiddenError("Line not found");
      let stems = v.stems !== undefined ? stemsFrom(v.stems) : line.stems;
      const recipeId = v.recipeId === undefined ? line.recipeId : v.recipeId || null;
      if (recipeId && recipeId !== line.recipeId && (v.stems === undefined || v.stems.trim() === "")) {
        const [r] = await tx.select().from(floralRecipes).where(eq(floralRecipes.id, recipeId));
        if (r) stems = r.stems;
      }
      await tx.update(floralLines).set({ quantity: v.quantity, recipeId, stems, instructions: v.instructions ?? line.instructions, name: v.name ?? line.name, edited: true, updatedBy: session.userId, updatedAt: new Date() }).where(eq(floralLines.id, line.id));
    });
  });
  revalidatePath("/floral", "layout");
  return res.ok ? { ok: true, message: "Saved" } : res;
}

/** Add a line the team needs that isn't in Goodshuffle (extra corsages, a toss bouquet…). */
export async function addLineAction(eventId: string, _prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:write");
    const v = lineSchema.extend({ name: z.string().trim().min(1, "Name the piece").max(200) }).parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    await withCtx(ctx, async (tx) => {
      let stems = v.stems ? stemsFrom(v.stems) : {};
      if (v.recipeId && !v.stems) {
        const [r] = await tx.select().from(floralRecipes).where(eq(floralRecipes.id, v.recipeId));
        if (r) stems = r.stems;
      }
      await tx.insert(floralLines).values({ orgId: ctx.orgId, eventId: id.parse(eventId), name: v.name, quantity: v.quantity, recipeId: v.recipeId || null, stems, instructions: v.instructions ?? null, source: "team", edited: true, updatedBy: session.userId });
    });
  });
  revalidatePath("/floral", "layout");
  return res.ok ? { ok: true, message: "Added" } : res;
}

/** Remove a line: the team's own lines are deleted; Goodshuffle drafts are hidden (kept for the record). */
export async function removeLineAction(lineId: string): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:write");
    const ctx = ctxFor(session);
    await withCtx(ctx, async (tx) => {
      const [line] = await tx.select().from(floralLines).where(eq(floralLines.id, id.parse(lineId)));
      if (!line) return;
      if (line.source === "team") await tx.delete(floralLines).where(eq(floralLines.id, line.id));
      else await tx.update(floralLines).set({ removedAt: new Date(), edited: true, updatedBy: session.userId }).where(eq(floralLines.id, line.id));
    });
  });
  revalidatePath("/floral", "layout");
  return res;
}

const orderedSchema = z.object({ flower: z.string().trim().min(1).max(120), ordered: z.union([z.literal(""), qty]).optional(), supplier: z.string().trim().max(120).optional(), note: z.string().trim().max(300).optional() });

/** Record what was actually ordered for a week (the "Ordered? / From whom?" columns). */
export async function saveOrderedAction(weekStart: string, _prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:write");
    const w = isoDate.parse(weekStart);
    const v = orderedSchema.parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    const values = { ordered: v.ordered === "" || v.ordered === undefined ? null : v.ordered, supplier: v.supplier || null, note: v.note || null, updatedBy: session.userId, updatedAt: new Date() };
    await withCtx(ctx, (tx) =>
      tx.insert(floralOrdered).values({ orgId: ctx.orgId, weekStart: w, flower: v.flower, ...values }).onConflictDoUpdate({ target: [floralOrdered.orgId, floralOrdered.weekStart, floralOrdered.flower], set: values }),
    );
  });
  revalidatePath("/floral/week");
  return res.ok ? { ok: true, message: "Saved" } : res;
}

const recipeSchema = z.object({ stems: z.string().max(2000), description: z.string().max(1000).optional(), match: z.string().max(1000).optional(), active: z.string().optional() });

/** Change a recipe in the library (manage). Existing event lines keep their own copy of the stems. */
export async function saveRecipeAction(recipeId: string, _prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:manage");
    const v = recipeSchema.parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    const match = (v.match ?? "").split("\n").map((l) => l.trim().toLowerCase().split(/\s*\+\s*/).filter(Boolean).join("|")).filter(Boolean);
    await withCtx(ctx, async (tx) => {
      await tx.update(floralRecipes).set({ stems: stemsFrom(v.stems), description: v.description ?? null, match, active: v.active === "on", updatedAt: new Date() }).where(eq(floralRecipes.id, id.parse(recipeId)));
      await audit(tx, ctx, "floral.recipe_update", recipeId);
    });
  });
  revalidatePath("/floral", "layout");
  return res.ok ? { ok: true, message: "Saved" } : res;
}

const flowerSchema = z.object({
  supplier: z.string().trim().max(120).optional(),
  packSize: z.coerce.number().min(0.01).max(10_000),
  unit: z.enum(["stem", "bunch"]),
  costPerUnit: z.union([z.literal(""), z.coerce.number().min(0).max(10_000)]).optional(),
  leadDays: z.coerce.number().int().min(0).max(60).optional(),
});

/** Supplier and pack size for a flower (manage). */
export async function saveFlowerAction(flowerId: string, _prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:manage");
    const v = flowerSchema.parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => tx.update(floralFlowers).set({ supplier: v.supplier || null, packSize: v.packSize, unit: v.unit, costPerUnit: v.costPerUnit === "" || v.costPerUnit === undefined ? null : v.costPerUnit, ...(v.leadDays !== undefined ? { leadDays: v.leadDays } : {}) }).where(and(eq(floralFlowers.id, id.parse(flowerId)))));
  });
  revalidatePath("/floral", "layout");
  return res.ok ? { ok: true, message: "Saved" } : res;
}

/** Add a flower to the catalog (manage), e.g. a new colour a couple asked for. */
export async function addFlowerAction(_prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  const res = await run(async () => {
    authorize(session, "floral:manage");
    const v = flowerSchema.extend({ name: z.string().trim().min(2).max(120) }).parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    await withCtx(ctx, (tx) => tx.insert(floralFlowers).values({ orgId: ctx.orgId, name: v.name, supplier: v.supplier || null, packSize: v.packSize, unit: v.unit, costPerUnit: v.costPerUnit === "" || v.costPerUnit === undefined ? null : v.costPerUnit, leadDays: v.leadDays ?? 4 }).onConflictDoNothing());
  });
  revalidatePath("/floral", "layout");
  return res.ok ? { ok: true, message: "Added" } : res;
}

const swapSchema = z.object({ from: z.string().trim().min(1).max(120), to: z.string().trim().min(1, "Pick the replacement flower").max(120), ratio: z.coerce.number().min(0.01).max(100).default(1), eventId: z.string().uuid().or(z.literal("")).optional() });

/** Swap one flower for another across a couple's event or the whole week (wholesaler out, palette change). Swapped lines become the team's. */
export async function swapFlowerAction(weekStart: string, _prev: unknown, fd: FormData): Promise<R> {
  const session = await requireSession();
  let changed = 0;
  const res = await run(async () => {
    authorize(session, "floral:write");
    const w = isoDate.parse(weekStart);
    const v = swapSchema.parse(Object.fromEntries(fd));
    const ctx = ctxFor(session);
    await withCtx(ctx, async (tx) => {
      const events = v.eventId
        ? [{ id: v.eventId }]
        : await tx.select({ id: opsEvents.id }).from(opsEvents).where(and(gte(opsEvents.eventDate, w), lte(opsEvents.eventDate, addDaysToDate(w, 6)), isNull(opsEvents.goneAt)));
      if (!events.length) return;
      const lines = await tx.select().from(floralLines).where(and(inArray(floralLines.eventId, events.map((e) => e.id)), isNull(floralLines.removedAt)));
      for (const l of lines) {
        if (!(v.from in l.stems)) continue;
        await tx.update(floralLines).set({ stems: swapFlower(l.stems, v.from, v.to, v.ratio), edited: true, updatedBy: session.userId, updatedAt: new Date() }).where(eq(floralLines.id, l.id));
        changed++;
      }
      await audit(tx, ctx, "floral.swap", v.eventId || w, { from: v.from, to: v.to, ratio: v.ratio, lines: changed });
    });
  });
  revalidatePath("/floral", "layout");
  return res.ok ? { ok: true, message: `Swapped in ${changed} piece${changed === 1 ? "" : "s"}` } : res;
}
