import { desc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { Ctx } from "@/db/client";
import { orderBook, orderBookSyncs } from "@/db/schema";
import { audit } from "@/server/audit";
import type { OrderBookSync } from "@/lib/order-book";
import { movedBackForReview, reconcileWon } from "@/server/won";

/** Replace the mirror with the newest master file's rows (one transaction: the old set is gone only if the new one lands). */
export async function replaceOrderBook(tx: Tx, ctx: Ctx, p: OrderBookSync, wonOpts: { allDates?: boolean; includeLost?: boolean } = {}) {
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
  // Won follows the confirmed booked list: mark matched leads Won, undo Wons a sync made for clients not on it
  const won = await reconcileWon(tx, ctx, sync.id, new Date(), wonOpts);
  const review = await movedBackForReview(tx);
  return { syncId: sync.id, rows: p.rows.length, latestBookedOn: latest, review: { toCheck: review.length, likelySpelling: review.filter((r) => r.likely).length }, won: { marked: won.won.length, movedBack: won.movedBack.length, lostOnList: won.lostOnList.length, unmatched: won.unmatched, errors: won.errors.length } };
}

export async function orderBookData(tx: Tx) {
  const [rows, [last]] = await Promise.all([
    tx.select({ eventDate: orderBook.eventDate, bookedOn: orderBook.bookedOn, venue: orderBook.venue, total: orderBook.total, net: orderBook.net, balance: orderBook.balance, invoiceType: orderBook.invoiceType }).from(orderBook).orderBy(orderBook.eventDate),
    tx.select().from(orderBookSyncs).orderBy(desc(orderBookSyncs.createdAt)).limit(1),
  ]);
  return { rows: rows as { eventDate: string; bookedOn: string | null; venue: string | null; total: number; net: number | null; balance: number | null; invoiceType: string | null }[], last: last ?? null };
}

export const orderBookCount = (tx: Tx) => tx.select({ n: sql<number>`count(*)::int` }).from(orderBook);

/** Money into bank accounts from Wave (uploaded transactions), minus transfers between Luxel's own accounts. */
export async function bankDepositsFromWave(tx: Tx) {
  const rows = await tx.execute<{ id: string; day: string; amount: string; description: string | null }>(sql`
    with bank as (
      select l.* from wave_ledger_lines l
      join wave_ledger_imports i on i.id = l.import_id and i.status = 'done'
      where l.type = 'ASSET' and (l.subtype = 'CASH_AND_BANK' or (l.subtype is null and l.account ~* '(chequing|checking|bank|savings)'))
    )
    select b.id::text as id, b.day::text as day, b.debit::text as amount, b.description
    from bank b
    where b.debit > 0
      and not exists (select 1 from bank o where o.txn is not null and o.txn = b.txn and o.id <> b.id and o.credit > 0)
    order by b.day`);
  const deposits = [...rows].map((r) => ({ id: r.id, day: r.day, amount: Number(r.amount), description: r.description }));
  const coverage = await tx.execute<{ from: string | null; to: string | null }>(sql`
    select min(date_from)::text as "from", max(date_to)::text as "to" from wave_ledger_imports where status = 'done'`);
  const c = [...coverage][0];
  return { deposits, coverage: c?.from && c?.to ? { from: c.from, to: c.to } : null };
}

export async function ordersForRecon(tx: Tx) {
  const rows = await tx
    .select({ id: orderBook.id, client: orderBook.client, eventDate: orderBook.eventDate, bookedOn: orderBook.bookedOn, total: orderBook.total, balance: orderBook.balance, deposit: orderBook.deposit, finalPayment: orderBook.finalPayment, paymentMethod: orderBook.paymentMethod })
    .from(orderBook);
  return rows as { id: string; client: string | null; eventDate: string; bookedOn: string | null; total: number; balance: number | null; deposit: number | null; finalPayment: number | null; paymentMethod: string | null }[];
}
