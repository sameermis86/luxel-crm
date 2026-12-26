import { desc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { Ctx } from "@/db/client";
import { orderBook, orderBookSyncs } from "@/db/schema";
import { audit } from "@/server/audit";
import type { OrderBookSync } from "@/lib/order-book";

/** Replace the mirror with the newest master file's rows (one transaction: the old set is gone only if the new one lands). */
export async function replaceOrderBook(tx: Tx, ctx: Ctx, p: OrderBookSync) {
  const latest = p.rows.reduce<string | null>((m, r) => (r.bookedOn && (!m || r.bookedOn > m) ? r.bookedOn : m), null);
  const [sync] = await tx
    .insert(orderBookSyncs)
    .values({ orgId: ctx.orgId, sourceFile: p.sourceFile, sourceModifiedAt: p.sourceModifiedAt ? new Date(p.sourceModifiedAt) : null, latestBookedOn: latest, rows: p.rows.length, skipped: p.skipped })
    .returning({ id: orderBookSyncs.id });
  await tx.delete(orderBook).where(eq(orderBook.orgId, ctx.orgId));
  for (let i = 0; i < p.rows.length; i += 500) {
    await tx.insert(orderBook).values(p.rows.slice(i, i + 500).map((r) => ({ ...r, orgId: ctx.orgId, syncId: sync.id })));
  }
  await audit(tx, ctx, "finance.order_book_sync", p.sourceFile, { rows: p.rows.length, skipped: p.skipped, latestBookedOn: latest });
  return { syncId: sync.id, rows: p.rows.length, latestBookedOn: latest };
}

export async function orderBookData(tx: Tx) {
  const [rows, [last]] = await Promise.all([
    tx.select({ eventDate: orderBook.eventDate, bookedOn: orderBook.bookedOn, venue: orderBook.venue, total: orderBook.total, net: orderBook.net, balance: orderBook.balance, invoiceType: orderBook.invoiceType }).from(orderBook).orderBy(orderBook.eventDate),
    tx.select().from(orderBookSyncs).orderBy(desc(orderBookSyncs.createdAt)).limit(1),
  ]);
  return { rows: rows as { eventDate: string; bookedOn: string | null; venue: string | null; total: number; net: number | null; balance: number | null; invoiceType: string | null }[], last: last ?? null };
}

export const orderBookCount = (tx: Tx) => tx.select({ n: sql<number>`count(*)::int` }).from(orderBook);
