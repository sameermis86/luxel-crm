import { and, gte, lt, sql } from "drizzle-orm";
import { withCtx, systemCtx, type Tx } from "@/db/client";
import { funnelEvents } from "@/db/schema";
import { funnelRows, type FunnelEvent } from "@/lib/funnel";

/** Store one anonymous event; a repeat of the same (visit, event, step) is ignored. */
export async function recordFunnelEvent(orgId: string, e: FunnelEvent, now = new Date()) {
  return withCtx(systemCtx(orgId), (tx) =>
    tx
      .insert(funnelEvents)
      .values({ orgId, tool: e.tool, session: e.session, event: e.event, step: e.step ?? "", context: e.context ?? null, createdAt: now })
      .onConflictDoNothing()
      .returning({ session: funnelEvents.session }),
  ).then((r) => r.length === 1);
}

/** Distinct visits per (event, step) for a tool in [from, to), as funnel rows. */
export async function toolFunnel(tx: Tx, tool: string, from: Date, to: Date) {
  const counts = await tx
    .select({ event: funnelEvents.event, step: funnelEvents.step, visits: sql<number>`count(distinct ${funnelEvents.session})::int` })
    .from(funnelEvents)
    .where(and(sql`${funnelEvents.tool} = ${tool}`, gte(funnelEvents.createdAt, from), lt(funnelEvents.createdAt, to)))
    .groupBy(funnelEvents.event, funnelEvents.step);
  const [first] = await tx.select({ at: sql<Date | null>`min(${funnelEvents.createdAt})` }).from(funnelEvents).where(sql`${funnelEvents.tool} = ${tool}`);
  return { rows: funnelRows(counts), since: first?.at ?? null };
}
