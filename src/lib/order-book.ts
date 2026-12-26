import { z } from "zod";

/**
 * The master order list lives in OneDrive (the "Luxel Orders" workbook, sheet "Orders 2026", raw rows; never the pivots).
 * A scheduled session reads the newest file and posts its rows here; each sync replaces the whole set.
 */
export const ORDER_BOOK_MAX_ROWS = 5000;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.number().finite().min(-10_000_000).max(10_000_000);
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const orderBookRowSchema = z.object({
  row: z.number().int().min(0).max(100_000),
  invoiceType: text(40),
  invoiceNumber: text(40),
  bookedOn: isoDate.nullish().transform((v) => v ?? null),
  venue: text(200),
  eventDate: isoDate,
  client: text(200),
  total: amount,
  net: amount.nullish().transform((v) => v ?? null),
  balance: amount.nullish().transform((v) => v ?? null),
  status: text(60),
});
export type OrderBookInput = z.infer<typeof orderBookRowSchema>;

export const orderBookSyncSchema = z
  .object({
    sourceFile: z.string().trim().min(1).max(300),
    sourceModifiedAt: z.string().datetime({ offset: true }).nullish().transform((v) => v ?? null),
    skipped: z.number().int().min(0).max(100_000).default(0),
    rows: z.array(orderBookRowSchema).min(1).max(ORDER_BOOK_MAX_ROWS),
  })
  .strict();
export type OrderBookSync = z.infer<typeof orderBookSyncSchema>;

export interface BookingTotals { events: number; total: number; net: number; balance: number }
const zero = (): BookingTotals => ({ events: 0, total: 0, net: 0, balance: 0 });
const add = (t: BookingTotals, r: { total: number; net: number | null; balance: number | null }) => {
  t.events += 1;
  t.total += r.total;
  t.net += r.net ?? 0;
  t.balance += r.balance ?? 0;
};
const round = (t: BookingTotals): BookingTotals => ({ events: t.events, total: Math.round(t.total * 100) / 100, net: Math.round(t.net * 100) / 100, balance: Math.round(t.balance * 100) / 100 });

type Row = { eventDate: string; total: number; net: number | null; balance: number | null };

/** Totals by event year, oldest first. */
export function bookingsByYear(rows: Row[]): { year: number; totals: BookingTotals }[] {
  const m = new Map<number, BookingTotals>();
  for (const r of rows) {
    const y = Number(r.eventDate.slice(0, 4));
    if (!m.has(y)) m.set(y, zero());
    add(m.get(y)!, r);
  }
  return [...m.entries()].sort(([a], [b]) => a - b).map(([year, t]) => ({ year, totals: round(t) }));
}

/** Twelve months of one event year (empty months included, so the table always has 12 rows). */
export function bookingsByMonth(rows: Row[], year: number): { month: number; totals: BookingTotals }[] {
  const months = Array.from({ length: 12 }, zero);
  for (const r of rows) if (Number(r.eventDate.slice(0, 4)) === year) add(months[Number(r.eventDate.slice(5, 7)) - 1], r);
  return months.map((t, i) => ({ month: i + 1, totals: round(t) }));
}
